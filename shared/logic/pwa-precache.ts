/**
 * The precache plan: which files of the build the service worker stores, and
 * the cache name that stands for their contents. Pure; no I/O, no Node APIs.
 * The hash function is passed in so `shared/` stays free of `node:crypto`.
 *
 * Refs: PWA-2.7, PWA-2.9, PWA-4.6, PWA-5.1, PWA-5.2; pwa-offline design 4.2, D5.
 */

import { CACHE_PREFIX, isApiPath } from './pwa-route.js';

export const SW_FORMAT = 1;
export const PRECACHE_BUDGET_BYTES = 4 * 1024 * 1024;

export type BuildFile = {
  /** Relative POSIX path inside dist, e.g. 'index.html', 'audio/words/cat.mp3'. */
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
};

export type PrecachePlan = {
  /** Keys, sorted, e.g. '/audio/words/cat.mp3', '/index.html'. */
  readonly urls: readonly string[];
  /** Relative paths left out, sorted. */
  readonly excluded: readonly string[];
  /** CACHE_PREFIX + 16 hex characters. */
  readonly cacheName: string;
  readonly totalBytes: number;
};

/** '\' becomes '/', and a leading './' or '/' is dropped. */
function normalise(relative: string): string {
  return relative.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '');
}

/** '/'-prefixed URL path; each segment is percent-encoded. */
export function toUrlPath(relative: string): string {
  const segments = normalise(relative).split('/').map((s) => encodeURIComponent(s));
  return `/${segments.join('/')}`;
}

/** True for a file that must not be precached (PWA-2.7, PWA-4.6). */
export function isExcludedFile(relative: string): boolean {
  const path = normalise(relative);
  const lower = path.toLowerCase();
  const base = lower.slice(lower.lastIndexOf('/') + 1);

  if (path === 'sw.js') return true;
  if (lower.endsWith('.map') || lower.endsWith('.md')) return true;
  if (base === '_headers' || base === '_redirects' || base === '.ds_store') return true;
  if (path === 'audio/NOTICE.txt' || path === 'audio/voice-manifest.json') return true;

  const first = lower.split('/')[0] ?? '';
  if (first === 'api') return true;
  return isApiPath(toUrlPath(path));
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function planPrecache(
  files: readonly BuildFile[],
  hash: (text: string) => string,
): PrecachePlan {
  // 1. Normalise, sort by (path, sha256), keep the first of equal paths.
  const normalised = files
    .map((f) => ({ path: normalise(f.path), sha256: f.sha256, bytes: f.bytes }))
    .filter((f) => f.path !== '')
    .sort((a, b) => compareText(a.path, b.path) || compareText(a.sha256, b.sha256));
  const unique: { path: string; sha256: string; bytes: number }[] = [];
  for (const f of normalised) {
    const last = unique[unique.length - 1];
    if (last === undefined || last.path !== f.path) unique.push(f);
  }

  // 2. Split.
  const included = unique.filter((f) => !isExcludedFile(f.path));
  const excluded = unique.filter((f) => isExcludedFile(f.path)).map((f) => f.path);

  // 3. URL keys, sorted.
  const entries = included
    .map((f) => ({ url: toUrlPath(f.path), sha256: f.sha256, bytes: f.bytes }))
    .sort((a, b) => compareText(a.url, b.url) || compareText(a.sha256, b.sha256));
  const urls = entries.map((e) => e.url);

  // 4 and 5. The cache name depends only on the paths and the contents.
  const canonical = `SW_FORMAT=${SW_FORMAT}\n${entries.map((e) => `${e.url}\t${e.sha256}\n`).join('')}`;
  const digest = hash(canonical);
  if (!/^[0-9a-f]{16,}$/.test(digest)) {
    throw new Error('planPrecache: hash must return lowercase hex of at least 16 characters');
  }
  const cacheName = `${CACHE_PREFIX}${digest.slice(0, 16)}`;

  // 6.
  const totalBytes = entries.reduce((sum, e) => sum + e.bytes, 0);

  return { urls, excluded, cacheName, totalBytes };
}
