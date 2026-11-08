/**
 * Tests for the service worker core, with an in-memory fake cache storage, a
 * scripted fake fetch and a fake clock. No browser, no network, no real caches.
 *
 * The last describe block (P12 source checks) READS THE DISK: it scans the
 * committed sources for calls and listeners the worker must never have
 * (PWA-9.5, design D18). It only reads.
 *
 * Refs: PWA-2.4, PWA-2.5, PWA-4.4, PWA-4.5, PWA-4.7, PWA-5.3 to PWA-5.6;
 * design P9, P10, P12.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { COMPLETE_KEY, staleCacheNames } from '../../../shared/logic/pwa-route.js';
import {
  createSwCore,
  INSTALL_CONCURRENCY,
  INSTALL_FETCH_TIMEOUT_MS,
  type CacheStorageLike,
  type ResponseLike,
  type SwCore,
  type SwRequest,
} from './sw-core.js';

const ORIGIN = 'https://sb.test';
const CURRENT = 'spellbound-precache-1111111111111111';
const OLD = 'spellbound-precache-0000000000000000';
const URLS = [
  '/assets/app-1.js',
  '/assets/font-1.woff2',
  '/audio/words/cat.mp3',
  '/icons/icon.svg',
  '/index.html',
  '/manifest.webmanifest',
] as const;

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

type ResOpts = {
  status?: number;
  type?: string;
  redirected?: boolean;
  contentType?: string | null;
  bytes?: number;
};

function res(opts: ResOpts = {}): ResponseLike {
  const status = opts.status ?? 200;
  const contentType = opts.contentType === undefined ? 'audio/mpeg' : opts.contentType;
  const bytes = opts.bytes ?? 8;
  const make = (): ResponseLike => ({
    status,
    ok: status >= 200 && status < 300,
    type: opts.type ?? 'basic',
    redirected: opts.redirected ?? false,
    headers: { get: (name) => (name.toLowerCase() === 'content-type' ? contentType : null) },
    clone: make,
    arrayBuffer: async () => new ArrayBuffer(bytes),
  });
  return make();
}

/** A good response for a fetch URL ('/' is the shell). */
function good(url: string): ResponseLike {
  return res({ contentType: url === '/' || url.endsWith('.html') ? 'text/html' : 'audio/mpeg' });
}

type FakeCaches = {
  storage: CacheStorageLike;
  store: Map<string, Map<string, ResponseLike>>;
  log: string[];
};

function makeCaches(failPutKey?: string): FakeCaches {
  const store = new Map<string, Map<string, ResponseLike>>();
  const log: string[] = [];
  const storage: CacheStorageLike = {
    keys: async () => [...store.keys()],
    open: async (name) => {
      log.push(`open ${name}`);
      let entries = store.get(name);
      if (entries === undefined) {
        entries = new Map();
        store.set(name, entries);
      }
      const m = entries;
      return {
        match: async (key) => m.get(key),
        put: async (key, response) => {
          if (key === failPutKey) throw new Error('quota');
          log.push(`put ${name} ${key}`);
          m.set(key, response);
        },
        keys: async () => [...m.keys()].map((k) => ({ url: ORIGIN + k })),
      };
    },
    delete: async (name) => {
      log.push(`delete ${name}`);
      return store.delete(name);
    },
  };
  return { storage, store, log };
}

function seed(fake: FakeCaches, name: string, keys: readonly string[], complete: boolean): void {
  const m = new Map<string, ResponseLike>();
  for (const k of keys) m.set(k, good(k));
  if (complete) m.set(COMPLETE_KEY, res());
  fake.store.set(name, m);
}

type FakeClock = {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  fire(ms: number): void;
  pending(): number;
};

function makeClock(): FakeClock {
  const timers = new Map<number, { fn: () => void; ms: number }>();
  let next = 0;
  return {
    setTimeout(fn, ms) {
      next += 1;
      timers.set(next, { fn, ms });
      return next;
    },
    clearTimeout(handle) {
      timers.delete(handle as number);
    },
    fire(ms) {
      for (const [id, t] of [...timers]) {
        if (t.ms === ms) {
          timers.delete(id);
          t.fn();
        }
      }
    },
    pending: () => timers.size,
  };
}

type Harness = {
  core: SwCore;
  fake: FakeCaches;
  clock: FakeClock;
  fetched: string[];
  inits: { cache: string }[];
  network: SwRequest[];
  maxInFlight: () => number;
};

function harness(opts: {
  fake?: FakeCaches;
  respond?: (url: string, init: { signal: AbortSignal }) => Promise<ResponseLike>;
  urls?: readonly string[];
} = {}): Harness {
  const fake = opts.fake ?? makeCaches();
  const clock = makeClock();
  const fetched: string[] = [];
  const inits: { cache: string }[] = [];
  const network: SwRequest[] = [];
  let inFlight = 0;
  let max = 0;
  const respond = opts.respond ?? (async (url: string) => good(url));
  const core = createSwCore({
    plan: { urls: opts.urls ?? URLS, cacheName: CURRENT },
    origin: ORIGIN,
    caches: fake.storage,
    fetch: async (url, init) => {
      fetched.push(url);
      inits.push({ cache: init.cache });
      inFlight += 1;
      max = Math.max(max, inFlight);
      try {
        // Let the other workers of the pool start before this one finishes.
        for (let i = 0; i < 5; i += 1) await Promise.resolve();
        return await respond(url, init);
      } finally {
        inFlight -= 1;
      }
    },
    fetchNetwork: async (request) => {
      network.push(request);
      return res({ contentType: 'text/plain' });
    },
    makeMarker: () => res({ contentType: 'text/plain', bytes: 1 }),
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
    clearTimeout: (h) => clock.clearTimeout(h),
  });
  return { core, fake, clock, fetched, inits, network, maxInFlight: () => max };
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 1));

function req(url: string, over: Partial<SwRequest> = {}): SwRequest {
  return { method: 'GET', url: ORIGIN + url, navigate: false, hasRange: false, ...over };
}

// ---------------------------------------------------------------------------
// install
// ---------------------------------------------------------------------------

describe('install', () => {
  it('stores every entry, fetches the shell as "/", revalidates, and writes the marker last', async () => {
    const h = harness();
    await h.core.install();

    expect([...h.fetched].sort()).toEqual(['/', ...URLS.filter((u) => u !== '/index.html')].sort());
    expect(h.inits.every((i) => i.cache === 'no-cache')).toBe(true);

    const puts = h.fake.log.filter((l) => l.startsWith('put '));
    expect(puts).toHaveLength(URLS.length + 1);
    expect(puts[puts.length - 1]).toBe(`put ${CURRENT} ${COMPLETE_KEY}`);
    const stored = h.fake.store.get(CURRENT);
    expect(stored?.has('/index.html')).toBe(true);
    expect(stored?.has('/')).toBe(false);
  });

  it('runs at most 4 fetches at once', async () => {
    const many = Array.from({ length: 12 }, (_, i) => `/audio/words/w${i}.mp3`);
    const h = harness({ urls: many });
    await h.core.install();
    expect(INSTALL_CONCURRENCY).toBe(4);
    expect(h.maxInFlight()).toBe(4);
  });

  it('does nothing on a cache that is already complete', async () => {
    const fake = makeCaches();
    seed(fake, CURRENT, URLS, true);
    const h = harness({ fake });
    await h.core.install();
    expect(h.fetched).toHaveLength(0);
    expect(fake.log.filter((l) => l.startsWith('put '))).toHaveLength(0);
  });

  it('resumes: fetches only the missing entries', async () => {
    const fake = makeCaches();
    seed(fake, CURRENT, ['/assets/app-1.js', '/index.html'], false);
    const h = harness({ fake });
    await h.core.install();
    expect([...h.fetched].sort()).toEqual(
      ['/assets/font-1.woff2', '/audio/words/cat.mp3', '/icons/icon.svg', '/manifest.webmanifest'].sort(),
    );
    expect(fake.store.get(CURRENT)?.has(COMPLETE_KEY)).toBe(true);
  });

  it('removes only incomplete caches of other builds', async () => {
    const fake = makeCaches();
    seed(fake, 'spellbound-precache-aaaaaaaaaaaaaaaa', ['/x'], false);
    seed(fake, OLD, ['/y'], true);
    seed(fake, 'other-app-cache', ['/z'], false);
    const h = harness({ fake });
    await h.core.install();
    expect(fake.store.has('spellbound-precache-aaaaaaaaaaaaaaaa')).toBe(false);
    expect(fake.store.has(OLD)).toBe(true);
    expect(fake.store.has('other-app-cache')).toBe(true);
  });

  it('fails when a fetch passes the 30 s limit (the request is aborted)', async () => {
    const h = harness({
      respond: (url, init) =>
        url === '/assets/font-1.woff2'
          ? new Promise<ResponseLike>((_ok, rej) => {
              init.signal.addEventListener('abort', () => rej(new Error('aborted')));
            })
          : Promise.resolve(good(url)),
    });
    const outcome = h.core.install().then(
      () => 'ok',
      () => 'fail',
    );
    await flush();
    h.clock.fire(INSTALL_FETCH_TIMEOUT_MS);
    expect(await outcome).toBe('fail');
    expect(h.fake.store.get(CURRENT)?.has(COMPLETE_KEY)).toBe(false);
  });

  it('clears every timer it started', async () => {
    const h = harness();
    await h.core.install();
    expect(h.clock.pending()).toBe(0);
  });
});

describe('P9: a failed install changes nothing that works', () => {
  const kinds = ['reject', 'redirect', 'html', 'empty', 'notfound', 'opaque', 'put'] as const;

  it('holds for any failing entry and kind', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: URLS.length - 1 }),
        fc.constantFrom(...kinds),
        fc.boolean(),
        async (index, kind, hasOld) => {
          const bad = URLS[index] as string;
          const badFetchUrl = bad === '/index.html' ? '/' : bad;
          const fake = makeCaches(kind === 'put' ? bad : undefined);
          if (hasOld) seed(fake, OLD, ['/old.js', '/old.css'], true);
          const oldBefore = hasOld ? [...(fake.store.get(OLD)?.keys() ?? [])].sort() : [];

          const h = harness({
            fake,
            respond: async (url) => {
              if (url !== badFetchUrl) return good(url);
              switch (kind) {
                case 'reject':
                  throw new Error('network');
                case 'redirect':
                  return res({ redirected: true, contentType: bad.endsWith('.html') ? 'text/html' : 'audio/mpeg' });
                case 'html':
                  return res({ contentType: bad.endsWith('.html') ? 'image/png' : 'text/html' });
                case 'empty':
                  return res({ bytes: 0, contentType: bad.endsWith('.html') ? 'text/html' : 'audio/mpeg' });
                case 'notfound':
                  return res({ status: 404 });
                case 'opaque':
                  return res({ type: 'opaque' });
                case 'put':
                  return good(url);
              }
            },
          });

          await expect(h.core.install()).rejects.toBeDefined();

          expect(fake.store.get(CURRENT)?.has(COMPLETE_KEY) ?? false).toBe(false);
          if (hasOld) {
            expect([...(fake.store.get(OLD)?.keys() ?? [])].sort()).toEqual(oldBefore);
            expect(fake.log).not.toContain(`delete ${OLD}`);
          }
          for (const line of fake.log) {
            if (line.startsWith('delete ')) {
              expect(line.slice(7).startsWith('spellbound-precache-')).toBe(true);
              expect(line.slice(7)).not.toBe(OLD);
            }
          }

          // A later good install completes and fetches only what is missing.
          const stored = new Set(fake.store.get(CURRENT)?.keys() ?? []);
          const fakeAgain = makeCaches();
          fakeAgain.store.set(CURRENT, fake.store.get(CURRENT) ?? new Map());
          const retry = harness({ fake: fakeAgain });
          await retry.core.install();
          expect(fakeAgain.store.get(CURRENT)?.has(COMPLETE_KEY)).toBe(true);
          for (const f of retry.fetched) {
            expect(stored.has(f === '/' ? '/index.html' : f)).toBe(false);
          }
        },
      ),
      { numRuns: 60 },
    );
  });
});

// ---------------------------------------------------------------------------
// activate
// ---------------------------------------------------------------------------

describe('activate', () => {
  it('deletes our other caches and nothing else', async () => {
    const fake = makeCaches();
    for (const n of [CURRENT, OLD, 'x-spellbound-precache-1', 'Spellbound-Precache-1', 'workbox-precache', 'spellbound']) {
      seed(fake, n, [], false);
    }
    const h = harness({ fake });
    await h.core.activate();
    expect([...fake.store.keys()].sort()).toEqual(
      [CURRENT, 'x-spellbound-precache-1', 'Spellbound-Precache-1', 'workbox-precache', 'spellbound'].sort(),
    );
  });

  it('deletes exactly staleCacheNames for any set of names', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.oneof(
            fc.constantFrom(CURRENT, OLD, 'workbox-precache', 'x-spellbound-precache-1'),
            fc.stringMatching(/^spellbound-precache-[0-9a-f]{4}$/),
            fc.string({ maxLength: 12 }),
          ),
          { maxLength: 8 },
        ),
        async (names) => {
          const fake = makeCaches();
          for (const n of names) seed(fake, n, [], false);
          const before = [...fake.store.keys()];
          await harness({ fake }).core.activate();
          const deleted = before.filter((n) => !fake.store.has(n)).sort();
          expect(deleted).toEqual(staleCacheNames(before, CURRENT));
        },
      ),
      { numRuns: 60 },
    );
  });

  it('keeps going when one delete throws', async () => {
    const fake = makeCaches();
    seed(fake, 'spellbound-precache-aaaaaaaaaaaaaaaa', [], false);
    seed(fake, 'spellbound-precache-bbbbbbbbbbbbbbbb', [], false);
    const original = fake.storage.delete;
    let first = true;
    fake.storage.delete = async (name) => {
      if (first) {
        first = false;
        throw new Error('busy');
      }
      return original(name);
    };
    await expect(harness({ fake }).core.activate()).resolves.toBeUndefined();
    expect(fake.store.has('spellbound-precache-bbbbbbbbbbbbbbbb')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// decide and serve
// ---------------------------------------------------------------------------

describe('decide', () => {
  const h = harness();
  it('answers listed files and navigations from the precache', () => {
    expect(h.core.decide(req('/audio/words/cat.mp3'))).toEqual({ kind: 'precache', key: '/audio/words/cat.mp3' });
    expect(h.core.decide(req('/'))).toEqual({ kind: 'precache', key: '/index.html' });
    expect(h.core.decide(req('/anything?x=1', { navigate: true }))).toEqual({
      kind: 'precache',
      key: '/index.html',
    });
  });

  it('never touches /api, any method', () => {
    for (const method of ['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) {
      expect(h.core.decide(req('/api/say', { method })).kind).toBe('network-only');
      expect(h.core.decide(req('/%61pi/wordlist', { method, navigate: true })).kind).toBe('network-only');
    }
  });

  it('ignores other origins, non-GET, Range and unlisted files', () => {
    expect(h.core.decide({ ...req('/audio/words/cat.mp3'), url: 'https://other.test/audio/words/cat.mp3' }).kind).toBe('ignore');
    expect(h.core.decide(req('/index.html', { method: 'POST' })).kind).toBe('ignore');
    expect(h.core.decide(req('/audio/words/cat.mp3', { hasRange: true })).kind).toBe('ignore');
    expect(h.core.decide(req('/nothing.png')).kind).toBe('ignore');
  });
});

describe('serve', () => {
  it('returns the stored entry on a hit', async () => {
    const fake = makeCaches();
    seed(fake, CURRENT, URLS, true);
    const stored = fake.store.get(CURRENT)?.get('/audio/words/cat.mp3');
    const h = harness({ fake });
    expect(await h.core.serve('/audio/words/cat.mp3', req('/audio/words/cat.mp3'))).toBe(stored);
    expect(h.network).toHaveLength(0);
  });

  it('goes to the network on a miss and stores nothing', async () => {
    const fake = makeCaches();
    seed(fake, CURRENT, [], true);
    const h = harness({ fake });
    await h.core.serve('/icons/icon.svg', req('/icons/icon.svg'));
    expect(h.network).toHaveLength(1);
    expect(fake.log.filter((l) => l.startsWith('put '))).toHaveLength(0);
  });
});

describe('P10: bypassed requests never touch caches or the install fetch', () => {
  it('holds for any request sequence', () => {
    const paths = fc.constantFrom(
      '/api/say', '/API/wordlist', '/%61pi/x', '/api', '/index.html', '/', '/audio/words/cat.mp3', '/nothing', '/x?y=1',
    );
    const methods = fc.constantFrom('GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'get');
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            path: paths,
            method: methods,
            navigate: fc.boolean(),
            hasRange: fc.boolean(),
            foreign: fc.boolean(),
          }),
          { maxLength: 20 },
        ),
        (items) => {
          const h = harness();
          for (const it of items) {
            const url = (it.foreign ? 'https://other.test' : ORIGIN) + it.path;
            const d = h.core.decide({ method: it.method, url, navigate: it.navigate, hasRange: it.hasRange });
            if (d.kind !== 'precache') continue;
            expect(it.foreign).toBe(false);
            expect(it.method.toUpperCase()).toBe('GET');
          }
          // decide alone opens, writes and fetches nothing.
          expect(h.fake.log).toHaveLength(0);
          expect(h.fetched).toHaveLength(0);
          expect(h.network).toHaveLength(0);
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// P12: source checks (reads the disk)
// ---------------------------------------------------------------------------

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function walkTs(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkTs(p, out);
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts') && !p.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

describe('P12: updates cannot take over (source checks)', () => {
  const FORBIDDEN_IN_WORKER: readonly RegExp[] = [
    /skipWaiting/,
    /claim\(/,
    /'message'/,
    /"message"/,
    /postMessage/,
    /BroadcastChannel/,
    /openWindow/,
    /showNotification/,
    /PushManager/,
    /SyncManager/,
    /periodicSync/,
    /\bsync\b/,
    /importScripts/,
  ];

  for (const file of ['sw/sw.ts', 'sw/sw-core.ts']) {
    it(`${file} has none of the forbidden calls`, () => {
      const text = readFileSync(join(SRC, file), 'utf8');
      for (const re of FORBIDDEN_IN_WORKER) {
        expect(re.test(text), `${file} matches ${String(re)}`).toBe(false);
      }
    });
  }

  it('no app source listens for worker updates or the install prompt', () => {
    for (const file of walkTs(SRC)) {
      const text = readFileSync(file, 'utf8');
      for (const word of ['controllerchange', 'updatefound', 'beforeinstallprompt', '.update(']) {
        expect(text.includes(word), `${file} contains ${word}`).toBe(false);
      }
    }
  });
});
