/**
 * Service worker core: install, activate, decide, serve.
 *
 * A factory over injected dependencies (cache storage, fetch, timers, plan), so
 * it runs in tests with fakes and never touches `self`, `caches` or `fetch`
 * directly. `sw.ts` connects it to the browser events.
 *
 * Hard rules (PWA-4, PWA-5):
 *  - every request is decided by `routeRequest` (shared/logic/pwa-route.ts);
 *  - the only cache writes are the install step's: precache entries and, last,
 *    the completion marker;
 *  - the factory has no way to skip waiting or claim clients.
 *
 * Local types are used instead of the WebWorker lib (design D17).
 *
 * Refs: PWA-2.4, PWA-2.5, PWA-4.4, PWA-4.5, PWA-5.3 to PWA-5.6; design 5, D4 to D7, D11, D12.
 */

import {
  CACHE_PREFIX,
  COMPLETE_KEY,
  fetchUrlFor,
  incompleteCacheNames,
  isAcceptableResponse,
  routeRequest,
  staleCacheNames,
  type RouteDecision,
} from '../../../shared/logic/pwa-route.js';

export type ResponseLike = {
  readonly status: number;
  readonly ok: boolean;
  readonly type: string;
  readonly redirected: boolean;
  readonly headers: { get(name: string): string | null };
  clone(): ResponseLike;
  arrayBuffer(): Promise<ArrayBuffer>;
};

export type CacheLike = {
  match(key: string): Promise<ResponseLike | undefined>;
  put(key: string, response: ResponseLike): Promise<void>;
  keys(): Promise<readonly { readonly url: string }[]>;
};

export type CacheStorageLike = {
  keys(): Promise<string[]>;
  open(name: string): Promise<CacheLike>;
  delete(name: string): Promise<boolean>;
};

export type SwRequest = {
  readonly method: string;
  readonly url: string;
  readonly navigate: boolean;
  readonly hasRange: boolean;
};

export type SwDeps = {
  readonly plan: { readonly urls: readonly string[]; readonly cacheName: string };
  /** The worker's own origin. */
  readonly origin: string;
  readonly caches: CacheStorageLike;
  readonly fetch: (url: string, init: { cache: 'no-cache'; signal: AbortSignal }) => Promise<ResponseLike>;
  /** Plain fetch for a precache miss. */
  readonly fetchNetwork: (request: SwRequest) => Promise<ResponseLike>;
  /** A tiny 200 response used as the completion marker. */
  readonly makeMarker: () => ResponseLike;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

export type SwCore = {
  install(): Promise<void>;
  activate(): Promise<void>;
  decide(request: SwRequest): RouteDecision;
  serve(key: string, request: SwRequest): Promise<ResponseLike>;
};

export const INSTALL_CONCURRENCY = 4;
export const INSTALL_FETCH_TIMEOUT_MS = 30_000;

export function createSwCore(deps: SwDeps): SwCore {
  const { plan, caches } = deps;
  const urlSet: ReadonlySet<string> = new Set(plan.urls);

  /** Fetch one precache entry, check it, and store it. Throws on any problem. */
  async function fetchAndStore(cache: CacheLike, key: string): Promise<void> {
    const controller = new AbortController();
    const timer = deps.setTimeout(() => controller.abort(), INSTALL_FETCH_TIMEOUT_MS);
    try {
      const res = await deps.fetch(fetchUrlFor(key), { cache: 'no-cache', signal: controller.signal });
      const acceptable = isAcceptableResponse({
        key,
        status: res.status,
        ok: res.ok,
        type: res.type,
        redirected: res.redirected,
        contentType: res.headers.get('content-type'),
        contentLength: res.headers.get('content-length'),
      });
      if (!acceptable) throw new Error(`install: refused ${key}`);
      // The body must not be empty (a header may be missing). Read a clone, so
      // the original can still be stored. The limit covers this read too.
      const bytes = (await res.clone().arrayBuffer()).byteLength;
      if (bytes === 0) throw new Error(`install: empty ${key}`);
      deps.clearTimeout(timer);
      await cache.put(key, res);
    } finally {
      deps.clearTimeout(timer);
    }
  }

  /** Names of our caches that have a completion marker. Unknown counts as complete (never delete). */
  async function completeNames(all: readonly string[]): Promise<Set<string>> {
    const complete = new Set<string>();
    for (const name of all) {
      if (!name.startsWith(CACHE_PREFIX)) continue;
      try {
        const cache = await caches.open(name);
        if ((await cache.match(COMPLETE_KEY)) !== undefined) complete.add(name);
      } catch {
        complete.add(name);
      }
    }
    return complete;
  }

  async function install(): Promise<void> {
    // 1. Housekeeping: remove our own half-built caches of other builds.
    const names = await caches.keys();
    const complete = await completeNames(names);
    for (const name of incompleteCacheNames(names, plan.cacheName, complete)) {
      try {
        await caches.delete(name);
      } catch {
        // Housekeeping only; a leftover is removed next time.
      }
    }

    // 2. This build already complete: keep it, fetch and write nothing.
    const cache = await caches.open(plan.cacheName);
    if ((await cache.match(COMPLETE_KEY)) !== undefined) return;

    // 3. Resume: only the entries that are not stored yet.
    const have = new Set<string>();
    for (const k of await cache.keys()) {
      try {
        have.add(new URL(k.url, deps.origin).pathname);
      } catch {
        // An unreadable key is simply not counted.
      }
    }
    const todo = plan.urls.filter((k) => !have.has(k));

    // 4. A pool of INSTALL_CONCURRENCY; the first failure stops new work.
    let next = 0;
    const state: { failed: boolean; error: unknown } = { failed: false, error: undefined };
    const runner = async (): Promise<void> => {
      while (!state.failed && next < todo.length) {
        const key = todo[next];
        next += 1;
        if (key === undefined) return;
        try {
          await fetchAndStore(cache, key);
        } catch (error) {
          if (!state.failed) {
            state.failed = true;
            state.error = error;
          }
        }
      }
    };
    const workers = Array.from({ length: Math.min(INSTALL_CONCURRENCY, todo.length) }, () => runner());
    await Promise.all(workers);
    if (state.failed) throw state.error;

    // 5. The marker is the last write.
    await cache.put(COMPLETE_KEY, deps.makeMarker());
  }

  async function activate(): Promise<void> {
    let names: string[];
    try {
      names = await caches.keys();
    } catch {
      return;
    }
    for (const name of staleCacheNames(names, plan.cacheName)) {
      try {
        await caches.delete(name);
      } catch {
        // A leftover cache is removed at the next activation.
      }
    }
  }

  function decide(request: SwRequest): RouteDecision {
    return routeRequest({
      method: request.method,
      url: request.url,
      origin: deps.origin,
      navigate: request.navigate,
      hasRange: request.hasRange,
      precache: urlSet,
    });
  }

  async function serve(key: string, request: SwRequest): Promise<ResponseLike> {
    try {
      const cache = await caches.open(plan.cacheName);
      const hit = await cache.match(key);
      if (hit !== undefined) return hit;
    } catch {
      // Storage trouble: fall through to the network.
    }
    // A miss goes to the network and is NOT stored (no run-time caching).
    return deps.fetchNetwork(request);
  }

  return { install, activate, decide, serve };
}
