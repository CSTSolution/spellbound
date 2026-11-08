/**
 * Service worker glue: connects `sw-core.ts` to the browser events. Nothing is
 * decided here; every request goes through `core.decide`.
 *
 * Exactly three listeners: install, activate, fetch. The worker never takes
 * over a page by itself: a new version waits until the old one is closed
 * (PWA-5.5). It makes no network request of its own except the install fetches
 * and the plain fetch for a precache miss.
 *
 * Built into dist/sw.js by scripts/pwa/build-sw.ts. Not unit tested (thin glue);
 * the logic is tested in sw-core.test.ts.
 *
 * Refs: PWA-4.1, PWA-4.4, PWA-4.7, PWA-5.5; design 5.5, D17.
 */

import { createSwCore, type CacheStorageLike, type ResponseLike, type SwRequest } from './sw-core.js';

type WaitableEvent = { waitUntil(promise: Promise<unknown>): void };

type FetchLikeEvent = {
  readonly request: {
    readonly method: string;
    readonly url: string;
    readonly mode: string;
    readonly headers: { has(name: string): boolean };
  };
  respondWith(response: Promise<ResponseLike>): void;
};

type WorkerScope = {
  readonly location: { readonly origin: string };
  readonly caches: unknown;
  addEventListener(type: 'install' | 'activate', listener: (event: WaitableEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchLikeEvent) => void): void;
};

const scope = self as unknown as WorkerScope;

const core = createSwCore({
  plan: __SB_PLAN__,
  origin: scope.location.origin,
  // The real CacheStorage has this shape; the local type only names what we use.
  caches: scope.caches as CacheStorageLike,
  fetch: (url, init) => fetch(url, init),
  fetchNetwork: (request) => fetch(request.url),
  makeMarker: () => new Response('ok', { status: 200, headers: { 'content-type': 'text/plain' } }),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
});

function toSwRequest(request: FetchLikeEvent['request']): SwRequest {
  return {
    method: request.method,
    url: request.url,
    navigate: request.mode === 'navigate',
    hasRange: request.headers.has('range'),
  };
}

scope.addEventListener('install', (event) => {
  event.waitUntil(core.install());
});

scope.addEventListener('activate', (event) => {
  event.waitUntil(core.activate());
});

scope.addEventListener('fetch', (event) => {
  const swRequest = toSwRequest(event.request);
  const decision = core.decide(swRequest);
  // Bypass: no respondWith, so the browser handles it as if no worker existed.
  if (decision.kind !== 'precache') return;
  event.respondWith(core.serve(decision.key, swRequest));
});
