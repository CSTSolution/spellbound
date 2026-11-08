/**
 * Service worker routing: the ONE place that decides what the worker does with
 * a request, plus the small pure checks the install and activate steps use.
 * Pure; no I/O, no timers, no DOM beyond the standard `URL`.
 *
 * Refs: PWA-2.4, PWA-2.5, PWA-4.1 to PWA-4.4, PWA-5.3, PWA-5.4, PWA-5.6;
 * pwa-offline design 4.1, D3, D13.
 */

export const CACHE_PREFIX = 'spellbound-precache-';
export const SHELL_KEY = '/index.html';
/** The completion marker; never part of a precache list. */
export const COMPLETE_KEY = '/__spellbound-complete__';

export type RouteDecision =
  | { readonly kind: 'precache'; readonly key: string }
  | { readonly kind: 'network-only' }
  | { readonly kind: 'ignore' };

export type RouteInput = {
  readonly method: string;
  readonly url: string;
  /** The worker's own origin. */
  readonly origin: string;
  /** `request.mode === 'navigate'`. */
  readonly navigate: boolean;
  /** A Range header is present. */
  readonly hasRange: boolean;
  /** Precache keys, e.g. '/index.html', '/audio/words/cat.mp3'. */
  readonly precache: ReadonlySet<string>;
};

const MAX_DECODE_ROUNDS = 4;

/**
 * True if the path is, or could be read as, `/api` or something under it.
 * Decodes again and again, so `/%61pi/x`, `/api%2Fx` and `/%2561pi/x` all count.
 * Anything that cannot be decoded, or still changes after the last round, counts
 * too: a false positive only means "network only", which is harmless.
 */
export function isApiPath(pathname: string): boolean {
  let current = pathname;
  let settled = false;
  for (let round = 0; round < MAX_DECODE_ROUNDS; round += 1) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return true;
    }
    if (next === current) {
      settled = true;
      break;
    }
    current = next;
  }
  if (!settled) {
    // One more try: the last round may have produced a stable string.
    try {
      if (decodeURIComponent(current) !== current) return true;
    } catch {
      return true;
    }
  }

  let path = current.toLowerCase().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  if (!path.startsWith('/')) path = `/${path}`;

  const out: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      out.pop();
      continue;
    }
    out.push(segment);
  }
  const resolved = `/${out.join('/')}`;
  // A trailing-segment check: '/api', '/api/x', '/api.json', but not '/apiary'.
  return /^\/api(?![a-z0-9_-])/.test(resolved);
}

export function routeRequest(input: RouteInput): RouteDecision {
  let u: URL;
  try {
    u = new URL(input.url);
  } catch {
    return { kind: 'ignore' };
  }
  // Another origin is never ours, even if its path starts with /api/.
  if (u.origin === 'null' || u.origin !== input.origin) return { kind: 'ignore' };
  // Same-origin /api is network-only for every method; checked before the method.
  if (isApiPath(u.pathname)) return { kind: 'network-only' };
  if (input.method.toUpperCase() !== 'GET') return { kind: 'ignore' };
  if (input.hasRange) return { kind: 'ignore' };

  const key = u.pathname === '/' ? SHELL_KEY : u.pathname;
  if (input.precache.has(key)) return { kind: 'precache', key };
  if (input.navigate && input.precache.has(SHELL_KEY)) {
    return { kind: 'precache', key: SHELL_KEY };
  }
  return { kind: 'ignore' };
}

/** The URL to fetch for a precache key: the shell is fetched as '/', not '/index.html'. */
export function fetchUrlFor(key: string): string {
  return key === SHELL_KEY ? '/' : key;
}

export type ResponseFacts = {
  readonly key: string;
  readonly status: number;
  readonly ok: boolean;
  readonly type: string;
  readonly redirected: boolean;
  readonly contentType: string | null;
  readonly contentLength: string | null;
};

/**
 * Whether an install response may be stored: a plain 200 from our own origin,
 * not a redirect, not empty, and HTML only for an .html key.
 */
export function isAcceptableResponse(r: ResponseFacts): boolean {
  if (r.status !== 200 || !r.ok) return false;
  if (r.type !== 'basic') return false;
  if (r.redirected) return false;
  if (r.contentLength === '0') return false;
  const isHtmlType = (r.contentType ?? '').toLowerCase().startsWith('text/html');
  const wantsHtml = r.key.toLowerCase().endsWith('.html');
  return wantsHtml ? isHtmlType : !isHtmlType;
}

function ourNames(all: readonly string[], current: string): string[] {
  return [...new Set(all)]
    .filter((n) => n.startsWith(CACHE_PREFIX) && n !== current)
    .sort();
}

/** Our caches that are not the current one (deleted when a new worker activates). */
export function staleCacheNames(all: readonly string[], current: string): string[] {
  return ourNames(all, current);
}

/** Our caches that are not the current one and have no completion marker. */
export function incompleteCacheNames(
  all: readonly string[],
  current: string,
  complete: ReadonlySet<string>,
): string[] {
  return ourNames(all, current).filter((n) => !complete.has(n));
}
