import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  CACHE_PREFIX,
  SHELL_KEY,
  fetchUrlFor,
  incompleteCacheNames,
  isAcceptableResponse,
  isApiPath,
  routeRequest,
  staleCacheNames,
  type ResponseFacts,
  type RouteInput,
} from './pwa-route.js';

const ORIGIN = 'https://app.test';
const SET = new Set(['/index.html', '/assets/a.js', '/audio/words/cat.mp3']);

function route(over: Partial<RouteInput> & { url: string }): ReturnType<typeof routeRequest> {
  return routeRequest({
    method: 'GET',
    origin: ORIGIN,
    navigate: false,
    hasRange: false,
    precache: SET,
    ...over,
  });
}

describe('isApiPath', () => {
  it.each([
    '/api/say',
    '/API/say',
    '/api',
    '/api/',
    '/%61pi/say',
    '/api%2Fsay',
    '//api/say',
    '/api\\say',
    '/x/../api/say',
    '/%2561pi/say',
    '/api%zz',
    '/api.json',
    '/%2Fapi/say',
  ])('%s is an API path', (p) => {
    expect(isApiPath(p)).toBe(true);
  });

  it.each(['/apiary', '/apix.png', '/assets/a.js', '/', '/index.html', '/audio/api.mp3', '/x/api'])(
    '%s is not an API path',
    (p) => {
      expect(isApiPath(p)).toBe(false);
    },
  );
});

describe('routeRequest: unit cases', () => {
  const apiUrls = [
    '/api/say',
    '/API/say',
    '/api',
    '/api/',
    '/%61pi/say',
    '/api%2Fsay',
    '//api/say',
    '/api\\say',
    '/x/../api/say',
    '/%2561pi/say',
    '/api%zz',
  ];

  it.each(apiUrls)('same-origin %s is network-only for GET and POST', (p) => {
    for (const method of ['GET', 'POST']) {
      expect(route({ url: `${ORIGIN}${p}`, method })).toEqual({ kind: 'network-only' });
    }
  });

  it.each(apiUrls)('other origin %s is ignored', (p) => {
    for (const method of ['GET', 'POST']) {
      expect(route({ url: `https://other.test${p}`, method })).toEqual({ kind: 'ignore' });
    }
  });

  it('answers /apiary and /apix.png as ordinary paths (ignored: not in the set)', () => {
    expect(route({ url: `${ORIGIN}/apiary` })).toEqual({ kind: 'ignore' });
    expect(route({ url: `${ORIGIN}/apix.png` })).toEqual({ kind: 'ignore' });
  });

  it('answers a listed asset from the precache', () => {
    expect(route({ url: `${ORIGIN}/assets/a.js` })).toEqual({ kind: 'precache', key: '/assets/a.js' });
  });

  it('maps / and /index.html to the shell key', () => {
    expect(route({ url: `${ORIGIN}/` })).toEqual({ kind: 'precache', key: SHELL_KEY });
    expect(route({ url: `${ORIGIN}/index.html` })).toEqual({ kind: 'precache', key: SHELL_KEY });
  });

  it('ignores POST to a listed path', () => {
    expect(route({ url: `${ORIGIN}/assets/a.js`, method: 'POST' })).toEqual({ kind: 'ignore' });
  });

  it('gives the shell to any navigation that is not an API path', () => {
    expect(route({ url: `${ORIGIN}/nothing/here?x=1#h`, navigate: true })).toEqual({
      kind: 'precache',
      key: SHELL_KEY,
    });
  });

  it('ignores a navigation when the set has no shell', () => {
    expect(route({ url: `${ORIGIN}/x`, navigate: true, precache: new Set(['/a']) })).toEqual({
      kind: 'ignore',
    });
  });

  it('ignores a Range request', () => {
    expect(route({ url: `${ORIGIN}/audio/words/cat.mp3`, hasRange: true })).toEqual({ kind: 'ignore' });
  });

  it('ignores a malformed URL', () => {
    expect(route({ url: 'not a url' })).toEqual({ kind: 'ignore' });
    expect(route({ url: '' })).toEqual({ kind: 'ignore' });
  });

  it('ignores the query when looking up the key', () => {
    expect(route({ url: `${ORIGIN}/audio/words/cat.mp3?v=2` })).toEqual({
      kind: 'precache',
      key: '/audio/words/cat.mp3',
    });
  });
});

describe('fetchUrlFor', () => {
  it('fetches the shell as /', () => {
    expect(fetchUrlFor('/index.html')).toBe('/');
    expect(fetchUrlFor('/assets/a.js')).toBe('/assets/a.js');
  });
});

// ---------------------------------------------------------------------------
// P1: /api/ is network-only (reference written from PWA-4.2, not from the code)
// ---------------------------------------------------------------------------

const methodArb = fc.constantFrom('GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS', 'PATCH', 'get', 'post');
const apiPrefixArb = fc.constantFrom(
  '/api',
  '/API',
  '/Api',
  '/aPi',
  '/%61pi',
  '/a%70i',
  '/%41%50%49',
  '/api%2F',
  '//api',
  '/\\api',
  '/x/../api',
  '/./api',
  '/%2561pi',
  '/%2F/api',
  '/api%zz',
  '/%zz/../api',
);
const apiSuffixArb = fc.constantFrom('', '/', '/say', '/wordlist', '/x/y.json');
const tailArb = fc.constantFrom('', '?a=1', '#frag', '?x=/api/say', '?a=1#b');

describe('P1: /api/ is network-only', () => {
  it('holds for disguised API paths, any method, any flags, any precache set', () => {
    fc.assert(
      fc.property(
        apiPrefixArb,
        apiSuffixArb,
        tailArb,
        methodArb,
        fc.boolean(),
        fc.boolean(),
        fc.subarray(['/index.html', '/api/x', '/assets/a.js', '/api']),
        (prefix, suffix, tail, method, navigate, hasRange, keys) => {
          const d = routeRequest({
            method,
            url: `${ORIGIN}${prefix}${suffix}${tail}`,
            origin: ORIGIN,
            navigate,
            hasRange,
            precache: new Set(keys),
          });
          expect(d).toEqual({ kind: 'network-only' });
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// P2: other origins and non-GET are never answered
// ---------------------------------------------------------------------------

/** A path segment that cannot start an API path ("api" starts with 'a'). */
const safeSegmentArb = fc.stringMatching(/^[b-z0-9]{1,6}$/);
const safePathArb = fc
  .array(safeSegmentArb, { minLength: 0, maxLength: 4 })
  .map((segs) => `/${segs.join('/')}`);

const otherOriginArb = fc.constantFrom(
  'https://other.test',
  'http://app.test',
  'https://app.test:8443',
  'https://sub.app.test',
  'https://app.test.evil.test',
);

describe('P2: other origins and non-GET are never answered', () => {
  it('other origin, any method, even /api paths: ignore', () => {
    fc.assert(
      fc.property(
        otherOriginArb,
        fc.oneof(safePathArb, apiPrefixArb),
        methodArb,
        fc.boolean(),
        (origin, path, method, navigate) => {
          expect(route({ url: `${origin}${path}`, method, navigate })).toEqual({ kind: 'ignore' });
        },
      ),
    );
  });

  it('malformed URL: ignore', () => {
    fc.assert(
      fc.property(fc.constantFrom('', 'x', '//', 'http://', ':::', '/api/say', 'a b'), methodArb, (url, method) => {
        expect(route({ url, method })).toEqual({ kind: 'ignore' });
      }),
    );
  });

  it('same origin, not API, method not GET: ignore', () => {
    fc.assert(
      fc.property(
        safePathArb,
        fc.constantFrom('POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS', 'PATCH', 'post', 'delete'),
        fc.boolean(),
        (path, method, navigate) => {
          expect(route({ url: `${ORIGIN}${path}`, method, navigate })).toEqual({ kind: 'ignore' });
        },
      ),
    );
  });

  it('a Range request is never answered from the precache', () => {
    fc.assert(
      fc.property(fc.oneof(safePathArb, fc.constantFrom('/', '/index.html', '/assets/a.js')), fc.boolean(), (path, navigate) => {
        const d = route({ url: `${ORIGIN}${path}`, hasRange: true, navigate });
        expect(d.kind).not.toBe('precache');
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// P3: the precache answers only listed files
// ---------------------------------------------------------------------------

describe('P3: precache answers only listed files', () => {
  const keyArb = fc
    .array(safeSegmentArb, { minLength: 1, maxLength: 3 })
    .map((segs) => `/${segs.join('/')}.mp3`);

  it('follows the reference and ignores query and fragment', () => {
    fc.assert(
      fc.property(
        fc.array(keyArb, { maxLength: 6 }),
        fc.boolean(),
        fc.array(keyArb, { maxLength: 3 }),
        fc.oneof(keyArb, safePathArb, fc.constant('/')),
        tailArb,
        fc.boolean(),
        (keys, withShell, extra, path, tail, navigate) => {
          const set = new Set([...keys, ...extra, ...(withShell ? [SHELL_KEY] : [])]);
          const base = routeRequest({
            method: 'GET',
            url: `${ORIGIN}${path}`,
            origin: ORIGIN,
            navigate,
            hasRange: false,
            precache: set,
          });
          const withTail = routeRequest({
            method: 'GET',
            url: `${ORIGIN}${path}${tail}`,
            origin: ORIGIN,
            navigate,
            hasRange: false,
            precache: set,
          });
          expect(withTail).toEqual(base);

          const key = path === '/' ? SHELL_KEY : path;
          if (set.has(key)) expect(base).toEqual({ kind: 'precache', key });
          else if (navigate && set.has(SHELL_KEY)) expect(base).toEqual({ kind: 'precache', key: SHELL_KEY });
          else expect(base).toEqual({ kind: 'ignore' });
          if (base.kind === 'precache') expect(set.has(base.key)).toBe(true);
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// P7: cleanup is safe
// ---------------------------------------------------------------------------

describe('cache names', () => {
  const current = `${CACHE_PREFIX}aaaaaaaaaaaaaaaa`;

  it('only our other caches are stale', () => {
    const all = [
      current,
      `${CACHE_PREFIX}abc`,
      'x-spellbound-precache-1',
      'Spellbound-Precache-1',
      'workbox-precache',
      'spellbound',
      `${CACHE_PREFIX}abc`,
    ];
    expect(staleCacheNames(all, current)).toEqual([`${CACHE_PREFIX}abc`]);
  });

  it('incomplete names skip the complete ones', () => {
    const a = `${CACHE_PREFIX}1`;
    const b = `${CACHE_PREFIX}2`;
    expect(incompleteCacheNames([a, b, current], current, new Set([a]))).toEqual([b]);
  });
});

describe('P7: cleanup is safe', () => {
  const nameArb = fc.oneof(
    fc.string({ maxLength: 12 }),
    fc.string({ maxLength: 8 }).map((s) => `${CACHE_PREFIX}${s}`),
    fc.constantFrom(
      'x-spellbound-precache-1',
      'Spellbound-Precache-1',
      'workbox-precache',
      'spellbound',
      `${CACHE_PREFIX}`,
    ),
  );

  it('stale names never include current, only our prefix, all of ours, no duplicates', () => {
    fc.assert(
      fc.property(fc.array(nameArb, { maxLength: 12 }), nameArb, (all, cur) => {
        const stale = staleCacheNames(all, cur);
        expect(stale).not.toContain(cur);
        expect(stale.every((n) => n.startsWith(CACHE_PREFIX))).toBe(true);
        expect(new Set(stale).size).toBe(stale.length);
        for (const n of all) {
          if (n.startsWith(CACHE_PREFIX) && n !== cur) expect(stale).toContain(n);
        }
        for (const bad of ['x-spellbound-precache-1', 'Spellbound-Precache-1', 'workbox-precache', 'spellbound']) {
          expect(stale).not.toContain(bad);
        }
      }),
    );
  });

  it('incomplete names are a subset of stale names without the complete ones', () => {
    fc.assert(
      fc.property(
        fc.array(nameArb, { maxLength: 12 }),
        nameArb,
        fc.array(nameArb, { maxLength: 6 }),
        (all, cur, completeList) => {
          const complete = new Set(completeList);
          const stale = new Set(staleCacheNames(all, cur));
          const inc = incompleteCacheNames(all, cur, complete);
          for (const n of inc) {
            expect(stale.has(n)).toBe(true);
            expect(complete.has(n)).toBe(false);
            expect(n).not.toBe(cur);
          }
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// P8: the response check
// ---------------------------------------------------------------------------

describe('isAcceptableResponse: unit cases', () => {
  const good: ResponseFacts = {
    key: '/audio/words/cat.mp3',
    status: 200,
    ok: true,
    type: 'basic',
    redirected: false,
    contentType: 'audio/mpeg',
    contentLength: '1234',
  };

  it('accepts a 200 audio/mpeg', () => {
    expect(isAcceptableResponse(good)).toBe(true);
  });
  it('rejects text/html for an mp3 key', () => {
    expect(isAcceptableResponse({ ...good, contentType: 'text/html; charset=utf-8' })).toBe(false);
    expect(isAcceptableResponse({ ...good, contentType: 'TEXT/HTML' })).toBe(false);
  });
  it('accepts text/html for the shell and rejects other types for it', () => {
    const shell = { ...good, key: '/index.html', contentType: 'text/html; charset=utf-8' };
    expect(isAcceptableResponse(shell)).toBe(true);
    expect(isAcceptableResponse({ ...shell, contentType: 'text/plain' })).toBe(false);
    expect(isAcceptableResponse({ ...shell, contentType: null })).toBe(false);
  });
  it('rejects a redirect, a 404, an opaque answer and an empty answer', () => {
    expect(isAcceptableResponse({ ...good, redirected: true })).toBe(false);
    expect(isAcceptableResponse({ ...good, status: 404, ok: false })).toBe(false);
    expect(isAcceptableResponse({ ...good, type: 'opaque' })).toBe(false);
    expect(isAcceptableResponse({ ...good, contentLength: '0' })).toBe(false);
  });
  it('accepts a missing content-length and a missing content-type for a non-HTML key', () => {
    expect(isAcceptableResponse({ ...good, contentLength: null, contentType: null })).toBe(true);
  });
});

describe('P8: the response check', () => {
  const factsArb: fc.Arbitrary<ResponseFacts> = fc.record({
    key: fc.constantFrom('/index.html', '/audio/words/cat.mp3', '/assets/a-1.js', '/assets/f.woff2', '/manifest.webmanifest'),
    status: fc.constantFrom(200, 200, 200, 204, 301, 404, 500),
    ok: fc.boolean(),
    type: fc.constantFrom('basic', 'basic', 'cors', 'opaque', 'error'),
    redirected: fc.boolean(),
    contentType: fc.constantFrom(
      null,
      'audio/mpeg',
      'text/html',
      'text/html; charset=utf-8',
      'TEXT/HTML',
      'Text/Html;charset=UTF-8',
      'application/javascript',
      'font/woff2',
    ),
    contentLength: fc.constantFrom(null, '0', '1', '4096'),
  });

  it('matches the rule of PWA-5.3', () => {
    fc.assert(
      fc.property(factsArb, (r) => {
        const html = (r.contentType ?? '').toLowerCase().startsWith('text/html');
        const base = r.status === 200 && r.ok && r.type === 'basic' && !r.redirected && r.contentLength !== '0';
        const typeOk = r.key.endsWith('.html') ? html : !html;
        expect(isAcceptableResponse(r)).toBe(base && typeOk);
      }),
    );
  });
});
