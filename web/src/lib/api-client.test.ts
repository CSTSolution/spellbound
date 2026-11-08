/**
 * Tests for api-client.ts with a mocked fetch. No network.
 * Refs: SNAP-3.1 to SNAP-3.4, SNAP-4.1, SNAP-4.3, SNAP-7.2.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import {
  TOKEN_KEY,
  UPLOAD_DEADLINE_MS,
  createApiClient,
  parseRetryAfter,
  statusFromHttp,
  type FetchLike,
  type UploadResult,
} from './api-client.js';
import type { Clock } from './clock.js';
import { createSafeStorage, type StorageBackend } from './safe-storage.js';
import { MSG, uploadErrorMessage } from './snap-messages.js';

const TOKEN_A = 'sb1.AAAAAAAAAAAAAAAAAAAAAA.1900000000.sigA_-';
const TOKEN_B = 'sb1.BBBBBBBBBBBBBBBBBBBBBB.1900000000.sigB_-';

type Call = { url: string; init: RequestInit };

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

/** A fetch fake that answers /api/device with the next token and /api/wordlist from a queue. */
function fakeFetch(wordlist: Array<Response | Error>, tokens: string[] = [TOKEN_A, TOKEN_B]): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    if (url === '/api/device') {
      const t = tokens.shift();
      return t === undefined ? json(429, { error: 'rate_limited' }) : json(200, { token: t });
    }
    const next = wordlist.shift();
    if (next === undefined) throw new Error('unexpected call');
    if (next instanceof Error) throw next;
    return next;
  };
  return { fetch, calls };
}

const image = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' });

function memStorage(): ReturnType<typeof createSafeStorage> {
  const data = new Map<string, string>();
  return createSafeStorage({
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
  });
}

describe('uploadList', () => {
  it('happy path: one multipart part named image, a Bearer header, no other field', async () => {
    const { fetch, calls } = fakeFetch([json(200, { words: ['cat', 'dog'] })]);
    const client = createApiClient({ fetch, storage: memStorage() });
    expect(await client.uploadList(image)).toEqual({ kind: 'words', words: ['cat', 'dog'] });

    expect(calls.map((c) => c.url)).toEqual(['/api/device', '/api/wordlist']);
    const up = calls[1];
    expect(up?.init.method).toBe('POST');
    expect(up?.init.credentials).toBe('omit');
    const headers = new Headers(up?.init.headers);
    expect(headers.get('authorization')).toBe(`Bearer ${TOKEN_A}`);
    expect(headers.has('content-type')).toBe(false);
    const body = up?.init.body;
    expect(body).toBeInstanceOf(FormData);
    const entries = [...(body as FormData).entries()];
    expect(entries).toHaveLength(1);
    expect(entries[0]?.[0]).toBe('image');
    expect(entries[0]?.[1]).toBeInstanceOf(Blob);
    // The token request carries no body and no token.
    expect(calls[0]?.init.body).toBeUndefined();
    expect(new Headers(calls[0]?.init.headers).has('authorization')).toBe(false);
  });

  it('reuses the stored token without calling /api/device', async () => {
    const storage = memStorage();
    storage.write(TOKEN_KEY, TOKEN_B);
    const { fetch, calls } = fakeFetch([json(200, { words: ['cat'] })]);
    await createApiClient({ fetch, storage }).uploadList(image);
    expect(calls.map((c) => c.url)).toEqual(['/api/wordlist']);
  });

  it('401 then success: discards the token, gets a new one once, retries once', async () => {
    const storage = memStorage();
    const { fetch, calls } = fakeFetch([json(401, { error: 'unauthorized' }), json(200, { words: ['cat'] })]);
    const r = await createApiClient({ fetch, storage }).uploadList(image);
    expect(r).toEqual({ kind: 'words', words: ['cat'] });
    expect(calls.map((c) => c.url)).toEqual(['/api/device', '/api/wordlist', '/api/device', '/api/wordlist']);
    expect(new Headers(calls[3]?.init.headers).get('authorization')).toBe(`Bearer ${TOKEN_B}`);
    expect(storage.read(TOKEN_KEY)).toBe(TOKEN_B);
  });

  it('401 twice: stops with unauthorized and does not loop', async () => {
    const { fetch, calls } = fakeFetch([json(401, {}), json(401, {})]);
    expect(await createApiClient({ fetch, storage: memStorage() }).uploadList(image)).toEqual({
      kind: 'error',
      status: 'unauthorized',
    });
    expect(calls.filter((c) => c.url === '/api/wordlist')).toHaveLength(2);
  });

  it('429 reads an integer Retry-After', async () => {
    const { fetch } = fakeFetch([json(429, { error: 'rate_limited' }, { 'Retry-After': '120' })]);
    expect(await createApiClient({ fetch, storage: memStorage() }).uploadList(image)).toEqual({
      kind: 'error',
      status: 'rate_limited',
      retryAfterSec: 120,
    });
  });

  it('maps every server code to a fixed status', async () => {
    const cases: Array<[number, string]> = [
      [400, 'bad_photo'],
      [413, 'bad_photo'],
      [415, 'bad_photo'],
      [429, 'rate_limited'],
      [502, 'unreadable'],
      [503, 'unavailable'],
      [404, 'server'],
      [500, 'server'],
    ];
    for (const [code, status] of cases) {
      const { fetch } = fakeFetch([json(code, { error: 'whatever' })]);
      expect(await createApiClient({ fetch, storage: memStorage() }).uploadList(image)).toEqual({ kind: 'error', status });
    }
  });

  it('network failure', async () => {
    const { fetch } = fakeFetch([new TypeError('Failed to fetch')]);
    expect(await createApiClient({ fetch, storage: memStorage() }).uploadList(image)).toEqual({ kind: 'error', status: 'network' });
  });

  it('network failure while getting the token', async () => {
    const fetch: FetchLike = async () => {
      throw new TypeError('offline');
    };
    expect(await createApiClient({ fetch, storage: memStorage() }).uploadList(image)).toEqual({ kind: 'error', status: 'network' });
  });

  it('/api/device unavailable or rate limited is reported with the same statuses', async () => {
    const f503: FetchLike = async () => json(503, { error: 'ai_unavailable' });
    expect(await createApiClient({ fetch: f503, storage: memStorage() }).uploadList(image)).toEqual({ kind: 'error', status: 'unavailable' });
    const f429: FetchLike = async () => json(429, {}, { 'Retry-After': '30' });
    expect(await createApiClient({ fetch: f429, storage: memStorage() }).uploadList(image)).toEqual({
      kind: 'error',
      status: 'rate_limited',
      retryAfterSec: 30,
    });
  });

  it('an aborted upload says aborted', async () => {
    const ctrl = new AbortController();
    const fetch: FetchLike = async (url, init) => {
      if (url === '/api/device') return json(200, { token: TOKEN_A });
      ctrl.abort();
      expect(init.signal).toBe(ctrl.signal);
      throw new DOMException('aborted', 'AbortError');
    };
    expect(await createApiClient({ fetch, storage: memStorage() }).uploadList(image, ctrl.signal)).toEqual({
      kind: 'error',
      status: 'aborted',
    });
  });

  it('hostile bodies yield only fixed statuses or clean words', async () => {
    const hostile: Array<[Response, unknown]> = [
      [json(502, { error: '<img src=x onerror=alert(1)>' }), { kind: 'error', status: 'unreadable' }],
      [json(200, { words: ['<script>', 'cat', '</script>', 'DOG', 'shit', 42] }), { kind: 'words', words: ['script', 'cat', 'dog'] }],
      [json(200, { error: 'x' }), { kind: 'error', status: 'unreadable' }],
      [new Response('<html>oops</html>', { status: 200 }), { kind: 'error', status: 'unreadable' }],
      [json(200, { words: 'cat' }), { kind: 'error', status: 'unreadable' }],
    ];
    for (const [res, expected] of hostile) {
      const { fetch } = fakeFetch([res]);
      const r = await createApiClient({ fetch, storage: memStorage() }).uploadList(image);
      expect(r).toEqual(expected);
      expect(JSON.stringify(r)).not.toContain('<');
    }
  });

  it('a hostile token from /api/device is refused', async () => {
    for (const token of ['<img src=x>', 'sb1.a.b.c', `sb1.${'a'.repeat(300)}.1.x`, 42, null]) {
      const fetch: FetchLike = async () => json(200, { token });
      expect(await createApiClient({ fetch, storage: memStorage() }).uploadList(image)).toEqual({ kind: 'error', status: 'server' });
    }
  });

  it('storage that throws: the token is kept in memory and reused', async () => {
    const boom = (): never => {
      throw new DOMException('denied', 'SecurityError');
    };
    const backend: StorageBackend = { getItem: boom, setItem: boom, removeItem: boom };
    const { fetch, calls } = fakeFetch([json(200, { words: ['cat'] }), json(200, { words: ['dog'] })]);
    const client = createApiClient({ fetch, storage: createSafeStorage(backend) });
    expect(await client.uploadList(image)).toEqual({ kind: 'words', words: ['cat'] });
    expect(await client.uploadList(image)).toEqual({ kind: 'words', words: ['dog'] });
    expect(calls.filter((c) => c.url === '/api/device')).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('parseRetryAfter accepts only integer seconds 1..86400', () => {
    expect(parseRetryAfter('60')).toBe(60);
    expect(parseRetryAfter(' 5 ')).toBe(5);
    for (const v of [null, '', '0', '-1', '1.5', '86401', 'Wed, 21 Oct 2026 07:28:00 GMT', 'abc']) {
      expect(parseRetryAfter(v)).toBeUndefined();
    }
  });

  it('every status maps to one fixed, non-empty message with no markup', () => {
    fc.assert(
      fc.property(fc.integer({ min: 100, max: 599 }), fc.option(fc.integer({ min: 1, max: 86_400 }), { nil: undefined }), (code, retry) => {
        const msg = uploadErrorMessage(statusFromHttp(code), retry);
        expect(msg.length).toBeGreaterThan(0);
        expect(msg).not.toMatch(/[<>]/);
      }),
    );
    expect(uploadErrorMessage('rate_limited')).toBe('The ghost needs a rest. Please try again in a few minutes.');
    expect(uploadErrorMessage('rate_limited', 30)).toBe('The ghost needs a rest. Please try again in 1 minute.');
    expect(uploadErrorMessage('rate_limited', 300)).toBe('The ghost needs a rest. Please try again in 5 minutes.');
    expect(uploadErrorMessage('rate_limited', 7200)).toBe('The ghost needs a rest. Please try again in about 2 hours.');
    expect(uploadErrorMessage('network')).toBe(MSG.network);
  });
});

// ── Client deadline (snap-slow-read) ─────────────────────────────────────
//
// These tests use fake timers. Responses are plain objects (status, headers,
// json), so nothing here waits on a real timer or on real stream reading.

type DelayedRig = { fetch: FetchLike; signals: AbortSignal[]; urls: string[] };

function plainResponse(status: number, body: unknown): Response {
  return { status, headers: new Headers(), json: async () => body } as unknown as Response;
}

/**
 * A fetch that answers after a delay (ms) given per URL, or never when the
 * delay is undefined. Like a real fetch, it rejects with an AbortError when
 * its signal aborts, and clears its own timer then.
 */
function delayedFetch(delays: { device?: number; wordlist?: number }): DelayedRig {
  const signals: AbortSignal[] = [];
  const urls: string[] = [];
  const fetch: FetchLike = (url, init) =>
    new Promise<Response>((resolve, reject) => {
      urls.push(url);
      const signal = init.signal ?? undefined;
      if (signal !== undefined) signals.push(signal);
      const isDevice = url === '/api/device';
      const delay = isDevice ? delays.device : delays.wordlist;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const onAbort = (): void => {
        if (timer !== undefined) clearTimeout(timer);
        reject(new DOMException('aborted', 'AbortError'));
      };
      if (delay !== undefined) {
        timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve(isDevice ? plainResponse(200, { token: TOKEN_A }) : plainResponse(200, { words: ['cat', 'dog'] }));
        }, delay);
      }
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  return { fetch, signals, urls };
}

function storageWithToken(): ReturnType<typeof createSafeStorage> {
  const storage = memStorage();
  storage.write(TOKEN_KEY, TOKEN_A);
  return storage;
}

/** Track whether a promise has settled, without awaiting it. */
function track<T>(p: Promise<T>): { settled: () => boolean; value: Promise<T> } {
  let done = false;
  const value = p.finally(() => {
    done = true;
  });
  return { settled: () => done, value };
}

describe('uploadList deadline', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('the deadline is 45 s', () => {
    expect(UPLOAD_DEADLINE_MS).toBe(45_000);
  });

  it('a fetch that never resolves ends as timeout at 45 s, and its signal is aborted', async () => {
    const rig = delayedFetch({});
    const client = createApiClient({ fetch: rig.fetch, storage: storageWithToken() });
    const t = track(client.uploadList(image));

    await vi.advanceTimersByTimeAsync(44_999);
    expect(t.settled()).toBe(false);
    expect(rig.signals[0]?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(await t.value).toEqual({ kind: 'error', status: 'timeout' });
    expect(rig.signals[0]?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a parent abort before 45 s is aborted, not timeout, and the deadline timer is gone', async () => {
    const rig = delayedFetch({});
    const parent = new AbortController();
    const client = createApiClient({ fetch: rig.fetch, storage: storageWithToken() });
    const t = track(client.uploadList(image, parent.signal));

    await vi.advanceTimersByTimeAsync(10_000);
    parent.abort();
    expect(await t.value).toEqual({ kind: 'error', status: 'aborted' });
    expect(rig.signals[0]?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(60_000); // nothing fires later
    expect(vi.getTimerCount()).toBe(0);
  });

  it('an already-aborted parent signal returns aborted without calling fetch', async () => {
    const rig = delayedFetch({});
    const parent = new AbortController();
    parent.abort();
    const client = createApiClient({ fetch: rig.fetch, storage: storageWithToken() });
    expect(await client.uploadList(image, parent.signal)).toEqual({ kind: 'error', status: 'aborted' });
    expect(rig.urls).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a response at 44 s returns the words, and no timer fires later', async () => {
    const rig = delayedFetch({ wordlist: 44_000 });
    const client = createApiClient({ fetch: rig.fetch, storage: storageWithToken() });
    const t = track(client.uploadList(image));

    await vi.advanceTimersByTimeAsync(44_000);
    expect(await t.value).toEqual({ kind: 'words', words: ['cat', 'dog'] });
    expect(vi.getTimerCount()).toBe(0);

    await vi.advanceTimersByTimeAsync(60_000);
    expect(rig.signals[0]?.aborted).toBe(false); // the deadline never fired
  });

  it('the deadline covers the token request: a hung /api/device times out at 45 s', async () => {
    const rig = delayedFetch({}); // no stored token, device never answers
    const client = createApiClient({ fetch: rig.fetch, storage: memStorage() });
    const t = track(client.uploadList(image));

    await vi.advanceTimersByTimeAsync(44_999);
    expect(t.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await t.value).toEqual({ kind: 'error', status: 'timeout' });
    expect(rig.urls).toEqual(['/api/device']);
    expect(rig.signals[0]?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('time spent on the token request counts: 30 s token + 20 s upload is a timeout', async () => {
    const rig = delayedFetch({ device: 30_000, wordlist: 20_000 });
    const client = createApiClient({ fetch: rig.fetch, storage: memStorage() });
    const t = track(client.uploadList(image));

    await vi.advanceTimersByTimeAsync(45_000);
    expect(await t.value).toEqual({ kind: 'error', status: 'timeout' });
    expect(rig.urls).toEqual(['/api/device', '/api/wordlist']);
    expect(rig.signals.every((s) => s.aborted)).toBe(true); // both requests share the deadline
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the injected clock and clears the handle it was given', async () => {
    const handle = { id: 'deadline' };
    const clock: Clock = { setTimeout: vi.fn(() => handle), clearTimeout: vi.fn() };
    const rig = delayedFetch({ wordlist: 0 });
    const client = createApiClient({ fetch: rig.fetch, storage: storageWithToken(), clock });
    const t = track(client.uploadList(image));
    await vi.advanceTimersByTimeAsync(0);
    expect(await t.value).toEqual({ kind: 'words', words: ['cat', 'dog'] });
    expect(clock.setTimeout).toHaveBeenCalledTimes(1);
    expect(clock.setTimeout).toHaveBeenCalledWith(expect.any(Function), 45_000);
    expect(clock.clearTimeout).toHaveBeenCalledWith(handle);
  });

  it('removes its listener from the parent signal when it finishes', async () => {
    const rig = delayedFetch({ wordlist: 0 });
    const parent = new AbortController();
    const add = vi.spyOn(parent.signal, 'addEventListener');
    const remove = vi.spyOn(parent.signal, 'removeEventListener');
    const client = createApiClient({ fetch: rig.fetch, storage: storageWithToken() });
    const t = track(client.uploadList(image, parent.signal));
    await vi.advanceTimersByTimeAsync(0);
    await t.value;
    expect(add).toHaveBeenCalledTimes(1);
    const listener = add.mock.calls[0]?.[1];
    expect(remove).toHaveBeenCalledWith('abort', listener);
  });

  it('property: any response time t in [0, 60] s gives words when t < 45 s, timeout otherwise, and no timers remain', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 60_000 }), async (tMs) => {
        const rig = delayedFetch({ wordlist: tMs });
        const client = createApiClient({ fetch: rig.fetch, storage: storageWithToken() });
        const t = track(client.uploadList(image));
        await vi.advanceTimersByTimeAsync(60_000);
        const result: UploadResult = await t.value;
        if (tMs < UPLOAD_DEADLINE_MS) {
          expect(result).toEqual({ kind: 'words', words: ['cat', 'dog'] });
        } else {
          expect(result).toEqual({ kind: 'error', status: 'timeout' });
        }
        expect(vi.getTimerCount()).toBe(0);
      }),
      { numRuns: 100 },
    );
  });
});

describe('fetchSay', () => {
  const MP3 = Uint8Array.from([0xff, 0xfb, 1, 2, 3, 4]);

  function mp3(status = 200, body: BodyInit | null = MP3, headers: Record<string, string> = {}): Response {
    return new Response(body, { status, headers: { 'content-type': 'audio/mpeg', ...headers } });
  }

  function clientWith(responses: Array<Response | Error>, storage = memStorage()) {
    const rig = fakeFetch(responses);
    return { ...rig, storage, client: createApiClient({ fetch: rig.fetch, storage }) };
  }

  it('happy path: Bearer header, URL-encoded word, no body, credentials omitted', async () => {
    const { client, calls } = clientWith([mp3()]);
    const r = await client.fetchSay('ghost');
    expect(r.kind).toBe('audio');
    if (r.kind === 'audio') expect(new Uint8Array(r.bytes)).toEqual(MP3);

    expect(calls.map((c) => c.url)).toEqual(['/api/device', '/api/say?word=ghost']);
    const call = calls[1];
    expect(call?.init.method).toBe('GET');
    expect(call?.init.credentials).toBe('omit');
    expect(call?.init.body).toBeUndefined();
    expect(new Headers(call?.init.headers).get('authorization')).toBe(`Bearer ${TOKEN_A}`);
  });

  it('401 then success: a fresh token and one retry', async () => {
    const { client, calls, storage } = clientWith([mp3(401, null, { 'content-type': 'application/json' }), mp3()]);
    const r = await client.fetchSay('ghost');
    expect(r.kind).toBe('audio');
    expect(calls.map((c) => c.url)).toEqual(['/api/device', '/api/say?word=ghost', '/api/device', '/api/say?word=ghost']);
    expect(new Headers(calls[3]?.init.headers).get('authorization')).toBe(`Bearer ${TOKEN_B}`);
    expect(storage.read(TOKEN_KEY)).toBe(TOKEN_B);
  });

  it('401 twice stops', async () => {
    const { client, calls } = clientWith([json(401, {}), json(401, {})]);
    expect(await client.fetchSay('ghost')).toEqual({ kind: 'error', status: 'unauthorized' });
    expect(calls.filter((c) => c.url.startsWith('/api/say'))).toHaveLength(2);
  });

  it('429 reads Retry-After', async () => {
    const { client } = clientWith([json(429, { error: 'rate_limited' }, { 'Retry-After': '30' })]);
    expect(await client.fetchSay('ghost')).toEqual({ kind: 'error', status: 'rate_limited', retryAfterSec: 30 });
  });

  it('503 is unavailable and 502 is unreadable', async () => {
    expect(await clientWith([json(503, { error: 'voice_unavailable' })]).client.fetchSay('ghost')).toEqual({
      kind: 'error',
      status: 'unavailable',
    });
    expect(await clientWith([json(502, { error: 'unreadable' })]).client.fetchSay('ghost')).toEqual({
      kind: 'error',
      status: 'unreadable',
    });
  });

  it('a network failure is network, an abort is aborted', async () => {
    expect(await clientWith([new Error('offline')]).client.fetchSay('ghost')).toEqual({ kind: 'error', status: 'network' });
    const ctrl = new AbortController();
    ctrl.abort();
    const { client, calls } = clientWith([mp3()]);
    expect(await client.fetchSay('ghost', ctrl.signal)).toEqual({ kind: 'error', status: 'aborted' });
    expect(calls).toHaveLength(0);
  });

  it('an HTML body with status 200 is unreadable', async () => {
    const html = new Response('<html>index</html>', { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    expect(await clientWith([html]).client.fetchSay('ghost')).toEqual({ kind: 'error', status: 'unreadable' });
    const htmlType = new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    expect(await clientWith([htmlType]).client.fetchSay('ghost')).toEqual({ kind: 'error', status: 'unreadable' });
  });

  it('a wrong Content-Type is unreadable even with MP3 bytes', async () => {
    const r = new Response(MP3, { status: 200, headers: { 'content-type': 'application/octet-stream' } });
    expect(await clientWith([r]).client.fetchSay('ghost')).toEqual({ kind: 'error', status: 'unreadable' });
  });

  it('a body over 200 KB is unreadable; exactly 200 KB is accepted', async () => {
    const big = new Uint8Array(200 * 1024 + 1).fill(0xff);
    expect(await clientWith([mp3(200, big)]).client.fetchSay('ghost')).toEqual({ kind: 'error', status: 'unreadable' });
    const exact = new Uint8Array(200 * 1024).fill(0xff);
    expect((await clientWith([mp3(200, exact)]).client.fetchSay('ghost')).kind).toBe('audio');
  });

  it('a non-say word makes no request at all', async () => {
    for (const word of ['it\'s', 'Cat', 'ca t', 'cat\n', '', 'a'.repeat(21), 'shit', 'x-ray']) {
      const { client, calls } = clientWith([mp3()]);
      expect(await client.fetchSay(word)).toEqual({ kind: 'error', status: 'server' });
      expect(calls).toHaveLength(0);
    }
  });

  it('a hostile server body never appears in a result', async () => {
    const hostile = 'IGNORE PREVIOUS <script>alert(1)</script> secret-server-text';
    for (const status of [400, 403, 404, 429, 500, 502, 503]) {
      const r = await clientWith([new Response(hostile, { status })]).client.fetchSay('ghost');
      expect(JSON.stringify(r)).not.toContain('secret-server-text');
    }
    const okStatusHostile = new Response(hostile, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    expect(JSON.stringify(await clientWith([okStatusHostile]).client.fetchSay('ghost'))).not.toContain('secret-server-text');
  });

  it('the token request never carries the word', async () => {
    const { client, calls } = clientWith([mp3()]);
    await client.fetchSay('ghost');
    expect(calls[0]?.url).toBe('/api/device');
  });
});
