# Design: pwa-offline

Refs use `PWA-n.m` from `requirements.md`. Property IDs (`P1`…`P16`) are the properties the tests must implement (section 12).

## 1. Overview

```
 BUILD TIME   npm run build  =  vite build web  &&  tsx scripts/pwa/build-sw.ts
 ─────────────────────────────────────────────────────────────────────────────
 web/index.html, web/src/**, web/public/**  ──vite──►  dist/   (hashed /assets/*, /audio/*, /icons/*, manifest, index.html)
                                                         │
 scripts/pwa/build-sw.ts                                 ▼
   1 walk dist/, sha256 of each file  ──►  planPrecache(files, sha256)   (pure, shared/logic/pwa-precache.ts)
   2 checkBuild(...)  (pure, shared/logic/pwa-build-check.ts)  ── fails the build on any problem
   3 vite build (lib mode, define __SB_PLAN__)  web/src/sw/sw.ts  ──►  dist/sw.js     (plan + cache name baked in)

 RUN TIME (production build only)
 ────────────────────────────────
 main.ts (last line) ─► registerServiceWorker()  ── after load + idle ──► /sw.js  (scope /, updateViaCache none)

 sw.js  = web/src/sw/sw.ts (glue) ─► web/src/sw/sw-core.ts (factory over injected caches / fetch / timers)
            │ decide(request)  ◄── shared/logic/pwa-route.ts (pure: routeRequest, isApiPath)
            ├─ 'precache'    → answer from cache `spellbound-precache-<16 hex>`   (cache-first, never stored at run time)
            ├─ 'network-only'→ bypass (no respondWith)    /api/*, any method
            └─ 'ignore'      → bypass (no respondWith)    other origin, non-GET, Range, not in the precache

 install:  fetch each URL (no-cache, 4 at a time, 30 s) → check → cache.put → marker last → done
 activate: delete OUR caches that are not the current one     (no skipWaiting, no clients.claim)
```

The app code (`engine`, `api-client`, stores) does not know the worker exists. The only app changes are: `main.ts` (one call at the end, and wiring the online status), `word-voice.ts` and the engine (the offline hint), `SnapListScreen.ts` and `snap-messages.ts` (the offline message), the font CSS, `index.html`, and new files.

Import rule (tech.md): `web/` and `server/` import `shared/`; neither imports the other. `scripts/pwa/` may import `shared/`. `server/` is not touched.

## 2. Decisions

| # | Decision | Why |
|---|----------|-----|
| D1 | A small hand-written service worker, no Workbox or other library. | The scope is tiny: precache everything, cache-first, never anything else. Workbox's value is run-time caching strategies, which PWA-4.5 forbids. The precache list must come from our own build step anyway (hashes of unhashed `public/` files). No new runtime code, nothing to pin or audit. |
| D2 | The worker is made by a script after `vite build`, not by a Vite plugin. The script bundles `web/src/sw/sw.ts` with Vite's own `build()` API in library mode (format `iife`, `publicDir: false`, `emptyOutDir: false`, `define: { __SB_PLAN__ }`). | The plan needs the final `dist/`. A plugin hook would run inside the build and be hard to test. Vite is already pinned, so no new dependency (no direct `esbuild` import either). |
| D3 | Routing is one pure function with three results: `precache`, `network-only`, `ignore`. `network-only` and `ignore` both mean "bypass" (no `respondWith`). | The two names keep the audit clear: `network-only` is the hard rule for `/api/`; `ignore` is everything that is not the worker's business. Tests can state the hard rule directly (P1) and the worker has one `if`. |
| D4 | Cache-first for precached files; a miss goes to the network and is **not** stored. No run-time caching. | The cache then holds exactly the build, so the cache name is the version (D5). |
| D5 | The cache name is `spellbound-precache-` + the first 16 hex characters of `sha256(canonical)`, where `canonical` is `SW_FORMAT=1\n` followed by one line `url\tfileSha256\n` per precached file, sorted by `url`. The hash function is passed in. | The name depends only on the contents and the paths. Unhashed `public/` files (audio, icons, manifest) are covered by their content hash. A logic-only change of `sw.js` (same assets) gives the same cache name; the install then sees a complete cache and keeps it (D6). `shared/` stays free of Node APIs. |
| D6 | Install checks every response and publishes atomically with a completion marker. A cache that already has the marker is kept as is. A cache of the same name without it is resumed (only missing files are fetched). The marker is the last write. | A flaky 2G download must not throw away what already arrived (poor connection is the main use). A cache is "complete" only with the marker, so nothing half-built is ever trusted. |
| D7 | Install does **not** verify the SHA-256 of the downloaded bytes against the build hashes. | A CDN or host feature that rewrites a file (script injection, minify) would make the install fail forever and the app would never be offline. The structural checks (status, not redirected, not empty, no `text/html` for a non-HTML path) catch the real hazards: captive portals and the host's single-page fallback. See residual risks. |
| D8 | The shell is stored under the key `/index.html` but fetched from `/`. | Caddy's `file_server` answers a request for `/index.html` with a redirect to `./` (it uses the directory URL as the canonical one for an index file). A redirected response is refused (PWA-5.3), so fetching `/index.html` would fail the install every time. `fetchUrlFor('/index.html') === '/'` is in the pure code and tested. Task 23 checks the redirect with `curl -I`; if it does not redirect, nothing is lost (the shell is still fetched as `/`). |
| D9 | PNG icons are made by `@resvg/resvg-js`, one dev dependency, pinned to exactly `2.6.2` (MPL-2.0; confirmed by the human, who runs this on an arm64 Mac). | Nothing in `node_modules` renders SVG (no sharp, canvas, or headless browser). resvg-js is a Rust renderer with prebuilt binaries, no system libraries, no fonts needed (the art has no text), and the same input gives the same bytes. Rejected: `sharp` (large native libvips download), a headless browser (huge), macOS `sips`/`qlmanage` (not SVG-faithful, not reproducible, Mac-only), a hand-made rasteriser (the SVG would not be the source of truth). It is a dev dependency only; nothing reaches the client bundle. |
| D10 | Fonts are self-hosted as `woff2` in `web/src/assets/fonts/` (hashed by the build), not in `public/`. | Hashed names are cacheable for a year (`immutable`), the build rewrites the `url()`, and the precache gets them with no extra rule. Fontsource-style Latin subsets are small. OpenDyslexic is the author's own pair of files, unmodified (its licence reserves the name). |
| D11 | The worker never calls `skipWaiting` or `clients.claim`, has no `message` listener, and the page has no `controllerchange` or `updatefound` listener. | A new version must not take over in the middle of a round or reload the page. The browser keeps the new worker waiting until no page of the old one is open, which is the next launch. The same code makes the very first visit non-controlled, so offline starts at the second launch (PWA-2.8). |
| D12 | Activation deletes only caches that start with `spellbound-precache-` and are not the current one. Install start deletes only our caches without a marker that are not this build's. | PWA-5.4 and PWA-5.6. Other apps or tools on the same origin keep their caches. |
| D13 | The route key is the URL **path** only (query and fragment are ignored). Any same-origin navigation gets the shell. | `/?x=1` must open the app offline. Only one page exists. |
| D14 | "Offline" means `navigator.onLine === false`, plus the `offline` event aborting a running upload. No probing, no ping, no memory of past failures. | A probe is a request to a server; it adds traffic and a way to track. The hint is right for the real case (airplane mode, no signal). A dead network with the hint still `true` keeps the existing 45 s and 6 s limits (PWA-7.4). |
| D15 | The offline check lives in the callers: `voiceCustomWord` gets an optional `isOffline`, `SnapListScreen` gets an optional `online`. `api-client.ts` does not change. | PWA-7.8. The client stays one place for HTTP; the callers decide whether to ask. |
| D16 | `theme_color` and `background_color` are both `#1A0A2E` (the `--bg` token). | The page background is that colour, so the launch screen and the status bar match the app. The index already has `theme-color` `#1A0A2E`. A test ties the three values together (P13). |
| D17 | The worker logic is a factory, `createSwCore(deps)`, over minimal local types; `sw.ts` is glue only and is not unit tested. The files do not use the `WebWorker` lib. | The root `tsconfig.json` has the `DOM` lib, which conflicts with `WebWorker`. Local interfaces (`CacheLike`, `ResponseLike`, `SwRequest`) keep the typecheck simple and let tests use fakes. |
| D18 | The asset tests read committed files from disk (fonts, manifest, icons, the real clip list). | Same exception as the voice spec's D14: the thing under test is the files. All other tests use fakes. |
| D19 | The precache budget is 4 MiB; the build fails above it. | The voice spec already caps clips at 3 MiB. The cap stops a large file from going into the precache by accident. |
| D20 | The browser's HTTP cache is left alone. `/api/say` answers can sit there because of their own headers (VOICE-7.4). | It is not the worker's cache and the voice spec owns those headers. See open point 5. |

## 3. Files

```
shared/logic/pwa-route.ts            pure: isApiPath, routeRequest, fetchUrlFor, isAcceptableResponse, staleCacheNames, incompleteCacheNames
shared/logic/pwa-route.test.ts
shared/logic/pwa-precache.ts         pure: isExcludedFile, toUrlPath, planPrecache
shared/logic/pwa-precache.test.ts
shared/logic/pwa-build-check.ts      pure: checkBuild
shared/logic/pwa-build-check.test.ts

web/src/sw/sw-core.ts                createSwCore(deps): install, activate, decide, serve
web/src/sw/sw-core.test.ts           fake caches / fetch / timers
web/src/sw/sw.ts                     glue (events → core); defines nothing else
web/src/sw/globals.d.ts              declare const __SB_PLAN__
web/src/sw/precache-real.test.ts     asset test: the real clip list and the fonts (PWA-9.6)
web/src/lib/sw-register.ts           registerServiceWorker(deps)
web/src/lib/sw-register.test.ts
web/src/lib/online-status.ts         createOnlineStatus(deps)
web/src/lib/online-status.test.ts
web/src/pwa/pwa-assets.test.ts       asset test: manifest, index.html tags, icons (IHDR), SVG rules
web/src/styles/fonts.css             @font-face
web/src/styles/fonts.test.ts         asset test: no third-party host, every url() exists, five font files + three licences exist and are referenced
web/src/assets/fonts/                vt323-latin-400-normal.woff2, nunito-latin-600-normal.woff2, nunito-latin-700-normal.woff2, OpenDyslexic-Regular.woff2, OpenDyslexic-Bold.woff2, OFL-VT323.txt, OFL-Nunito.txt, OFL-OpenDyslexic.txt, SOURCES.md (placed by the human)
web/public/manifest.webmanifest
web/public/icons/                    icon.svg, icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png
scripts/pwa/build-sw.ts              the build step
scripts/pwa/make-icons.ts            npm run pwa:icons
scripts/pwa/icons/                   icon.svg (any), icon-full-bleed.svg (maskable + Apple)
```

`tsx` resolves from the root (the voice spec confirmed it), and `tsconfig.json` already includes `scripts/**/*.ts`. The root `package.json` gets: `"build": "vite build web && tsx scripts/pwa/build-sw.ts"`, `"pwa:icons": "tsx scripts/pwa/make-icons.ts"`, and one `devDependencies` line for resvg-js (`"@resvg/resvg-js": "2.6.2"`, exact).

## 4. Pure logic (`shared/logic/`)

### 4.1 Routing (`pwa-route.ts`)

```ts
export const CACHE_PREFIX = 'spellbound-precache-';
export const SHELL_KEY = '/index.html';
export const COMPLETE_KEY = '/__spellbound-complete__';   // the marker; never in a precache list

export type RouteDecision =
  | { readonly kind: 'precache'; readonly key: string }
  | { readonly kind: 'network-only' }
  | { readonly kind: 'ignore' };

export type RouteInput = {
  readonly method: string;
  readonly url: string;
  readonly origin: string;              // the worker's own origin
  readonly navigate: boolean;           // request.mode === 'navigate'
  readonly hasRange: boolean;           // a Range header is present
  readonly precache: ReadonlySet<string>;   // keys, e.g. '/index.html', '/audio/words/cat.mp3'
};

export function isApiPath(pathname: string): boolean;
export function routeRequest(input: RouteInput): RouteDecision;
```

`isApiPath(pathname)`:
1. Decode with `decodeURIComponent` again and again until the string stops changing (at most 4 rounds). If any round throws, return `true`.
2. Lowercase, change every `\` to `/`, collapse runs of `/` to one, resolve `.` and `..` segments.
3. Return `true` if the result matches `^/api(?![a-z0-9_-])`. (So `/api`, `/api/x`, `/api.json` and `/api%00` all count; `/apiary` does not. A false positive only means "network only", which is harmless.)

`routeRequest`, in this order:
1. `new URL(url)` throws → `ignore`.
2. `u.origin !== origin` → `ignore`.
3. `isApiPath(u.pathname)` → `network-only` (any method).
4. `method.toUpperCase() !== 'GET'` → `ignore`.
5. `hasRange` → `ignore`.
6. `key = u.pathname === '/' ? SHELL_KEY : u.pathname`; `precache.has(key)` → `precache` with `key`.
7. `navigate` → `precache` with `SHELL_KEY` (only if `precache.has(SHELL_KEY)`, else `ignore`).
8. otherwise `ignore`.

Steps 2 and 3 are in this order on purpose: a request to another origin is never the worker's, even if its path starts with `/api/`; and same-origin `/api/` is never reached by the precache lookup.

```ts
export function fetchUrlFor(key: string): string;                // SHELL_KEY → '/', anything else → key
export function isAcceptableResponse(r: {
  key: string; status: number; ok: boolean; type: string; redirected: boolean;
  contentType: string | null; contentLength: string | null;
}): boolean;
// true only if: status 200, ok, type 'basic', !redirected, contentLength !== '0',
//   and (key ends with '.html' ? contentType starts with 'text/html' : contentType does not start with 'text/html')
export function staleCacheNames(all: readonly string[], current: string): string[];
// names that start with CACHE_PREFIX and are not `current`; sorted, no duplicates
export function incompleteCacheNames(all: readonly string[], current: string, complete: ReadonlySet<string>): string[];
// names that start with CACHE_PREFIX, are not `current`, and are not in `complete`
```

### 4.2 The plan (`pwa-precache.ts`)

```ts
export const SW_FORMAT = 1;
export const PRECACHE_BUDGET_BYTES = 4 * 1024 * 1024;

export type BuildFile = { readonly path: string; readonly sha256: string; readonly bytes: number };
//   path: relative POSIX path inside dist, e.g. 'index.html', 'audio/words/cat.mp3'

export type PrecachePlan = {
  readonly urls: readonly string[];       // keys, sorted, e.g. '/audio/words/cat.mp3', '/index.html'
  readonly excluded: readonly string[];   // relative paths left out, sorted
  readonly cacheName: string;             // CACHE_PREFIX + 16 hex
  readonly totalBytes: number;
};

export function toUrlPath(relative: string): string;       // '/'-prefixed, each segment encodeURIComponent'd
export function isExcludedFile(relative: string): boolean;
export function planPrecache(files: readonly BuildFile[], hash: (text: string) => string): PrecachePlan;
```

`isExcludedFile(relative)` is true for: `sw.js`; any name ending `.map` or `.md`; `_headers`; `_redirects`; `.DS_Store`; exactly `audio/NOTICE.txt` and `audio/voice-manifest.json`; any path whose first segment is `api` (case-insensitive) or for which `isApiPath(toUrlPath(path))` is true. Matching of the extension is case-insensitive.

`planPrecache`:
1. Normalise each path (strip a leading `./` or `/`, `\` → `/`). Sort by `(path, sha256)` and keep the first of equal paths (so the result does not depend on input order, and a duplicate never appears).
2. Split into excluded and included with `isExcludedFile`.
3. `urls` = included paths through `toUrlPath`, with `/index.html` kept as is (it is the shell key). Sorted.
4. `canonical = 'SW_FORMAT=1\n' + urls.map(u => u + '\t' + sha256 + '\n').join('')`.
5. `cacheName = CACHE_PREFIX + hash(canonical).slice(0, 16)`. `hash` must return lowercase hex of at least 16 characters, otherwise the function throws.
6. `totalBytes` = sum of `bytes` of the included files.

The function does not throw for the budget; `checkBuild` does (4.3).

### 4.3 The build check (`pwa-build-check.ts`)

```ts
export type BuildCheckInput = {
  plan: PrecachePlan;
  files: readonly string[];                // all relative paths found in dist
  clips: readonly string[];                // expected relative paths: 100 words + 26 letters, from the voice manifest
  fontFiles: readonly string[];            // relative paths of the woff2 files named by dist CSS
  manifestIcons: readonly string[];        // relative paths named by manifest.webmanifest
  textFiles: readonly { path: string; text: string }[];   // dist .css and .html
};
export function checkBuild(input: BuildCheckInput): string[];   // list of problems; empty = ok
```

It reports: no `index.html`; each missing clip; each font file or manifest icon not in `plan.urls`; no `manifest.webmanifest` in `plan.urls`; a plan url that `isApiPath`; any `fonts.googleapis.com`, `fonts.gstatic.com` or `@import url(http` in a text file; fewer than 5 font files (the three Latin files plus the two OpenDyslexic files); `plan.totalBytes > PRECACHE_BUDGET_BYTES`. The messages name the file, never file contents.

## 5. The worker (`web/src/sw/`)

### 5.1 Types and the factory

```ts
export type ResponseLike = {
  readonly status: number; readonly ok: boolean; readonly type: string; readonly redirected: boolean;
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
export type SwDeps = {
  plan: { readonly urls: readonly string[]; readonly cacheName: string };
  origin: string;
  caches: CacheStorageLike;
  fetch: (url: string, init: { cache: 'no-cache'; signal: AbortSignal }) => Promise<ResponseLike>;
  fetchNetwork: (request: SwRequest) => Promise<ResponseLike>;   // plain fetch for a precache miss
  makeMarker: () => ResponseLike;                                 // a tiny 200 response
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};
export type SwRequest = { method: string; url: string; navigate: boolean; hasRange: boolean };
export function createSwCore(deps: SwDeps): {
  install(): Promise<void>;
  activate(): Promise<void>;
  decide(request: SwRequest): RouteDecision;
  serve(key: string, request: SwRequest): Promise<ResponseLike>;
};
```

Constants: `INSTALL_CONCURRENCY = 4`, `INSTALL_FETCH_TIMEOUT_MS = 30_000`.

### 5.2 `install()`

1. `names = await caches.keys()`. For each of our names (`startsWith(CACHE_PREFIX)`) open it and ask for `COMPLETE_KEY`; collect `complete`. Delete every name in `incompleteCacheNames(names, cacheName, complete)`. (A failure while deleting is ignored: it is housekeeping.)
2. `cache = await caches.open(cacheName)`. If `cache.match(COMPLETE_KEY)` has an answer, return (this build is already complete; nothing is fetched or written).
3. `have = new Set(paths of await cache.keys())`; `todo = plan.urls.filter(k => !have.has(k))`.
4. Run `todo` through a pool of `INSTALL_CONCURRENCY`. For each key: `AbortController` + `setTimeout(abort, 30 s)` (always cleared); `res = await fetch(fetchUrlFor(key), { cache: 'no-cache', signal })`; build the input of `isAcceptableResponse`; if false, throw; confirm the body is not empty by reading `(await res.clone().arrayBuffer()).byteLength > 0`; `await cache.put(key, res)`. The first throw stops the pool (no new key is started) and rejects the install.
5. `await cache.put(COMPLETE_KEY, makeMarker())`.

Failure leaves: the active worker and its cache untouched; this build's partial cache without a marker (resumed next time, or removed at the next install start if a different build wins). It never deletes a cache that has a marker (P9).

### 5.3 `activate()`

`names = await caches.keys()`; delete each name in `staleCacheNames(names, cacheName)`. It does not call `clients.claim`. A failure in one delete does not stop the others and does not reject the activation (a leftover cache is removed at the next activation).

### 5.4 `decide()` and `serve()`

`decide(req)` calls `routeRequest({ ..., origin: deps.origin, precache: urlSet })`, where `urlSet` is built once from `plan.urls`.

`serve(key, req)`: `cache = await caches.open(cacheName)`; `hit = await cache.match(key)`; return `hit` if present; else `return deps.fetchNetwork(req)` (not stored). `serve` never calls `put`.

### 5.5 The glue (`sw.ts`)

```ts
// only these three listeners; no 'message', no 'push', no 'sync', no skipWaiting, no clients.claim
self.addEventListener('install',  (e) => e.waitUntil(core.install()));
self.addEventListener('activate', (e) => e.waitUntil(core.activate()));
self.addEventListener('fetch', (e) => {
  const d = core.decide(toSwRequest(e.request));
  if (d.kind !== 'precache') return;          // bypass: the browser handles it, no cache is touched
  e.respondWith(core.serve(d.key, toSwRequest(e.request)));
});
```

`toSwRequest` reads `method`, `url`, `mode === 'navigate'` and `headers.has('range')`. The file declares the minimal event types it needs itself. A source test (P12) reads `sw.ts` and `sw-core.ts` and fails if either contains `skipWaiting`, `claim(`, `'message'`, `showNotification`, `PushManager`, `SyncManager`, `periodicSync`, the whole word `sync` (the test uses `\bsync\b`, so `async` is fine), `postMessage`, `BroadcastChannel`, `openWindow` or `importScripts`.

## 6. The build step (`scripts/pwa/build-sw.ts`)

1. Read `dist/`. Fail with a fixed message if it is missing. Remove an old `dist/sw.js`.
2. Walk the files (sorted), hash each with `node:crypto` SHA-256, convert paths to POSIX.
3. `plan = planPrecache(files, (t) => sha256Hex(t))`.
4. Read `dist/audio/voice-manifest.json` for the 126 clip paths; read the dist CSS to find `woff2` files (the names after `url(`); read `dist/manifest.webmanifest` for the icon paths; read dist `.css` and `.html` as text.
5. `problems = checkBuild(...)`. If not empty, print them and exit 1.
6. `build({ configFile: false, publicDir: false, logLevel: 'warn', define: { __SB_PLAN__: JSON.stringify({ urls: plan.urls, cacheName: plan.cacheName }) }, build: { outDir: 'dist', emptyOutDir: false, minify: true, target: 'es2020', sourcemap: false, lib: { entry: 'web/src/sw/sw.ts', formats: ['iife'], name: 'sbSw', fileName: () => 'sw.js' } } })`.
7. Print `precache: N files, B bytes, cache spellbound-precache-…`.

The script prints names and counts only. It reads no `.env` file and makes no network request.

### 6.1 Size

Measured by the human before the build step existed: `web/public/audio` is 1,020 KB; `dist/assets` is 104 KB (CSS 17 KB, JS 84 KB); the five font files add about 261 KB. With the shell, the manifest and the icons, expect about 1.4 to 1.5 MB. The budget stays 4 MiB (PWA-2.9). The build prints the real number (task 12).

## 7. Fonts

`web/src/styles/fonts.css`, imported first in `main.ts`:

```css
@font-face {
  font-family: 'VT323';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url('../assets/fonts/vt323-latin-400-normal.woff2') format('woff2');
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
/* Nunito 600 and 700: same shape, files nunito-latin-600-normal.woff2 and nunito-latin-700-normal.woff2 */
/* OpenDyslexic: the author's own files, unmodified. No unicode-range, so a letter outside Latin is not dropped. */
@font-face {
  font-family: 'OpenDyslexic';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url('../assets/fonts/OpenDyslexic-Regular.woff2') format('woff2');
}
@font-face {
  font-family: 'OpenDyslexic';
  font-style: normal;
  font-weight: 700;
  font-display: swap;
  src: url('../assets/fonts/OpenDyslexic-Bold.woff2') format('woff2');
}
```

The browser downloads an `@font-face` file only when some rendered text uses that family. With the switch off, no element uses `--font-dyslexia`, so no OpenDyslexic file is requested online (about 100 KB saved); the worker precaches both files, so with the switch on, offline, they come from the precache. `--font-dyslexia` keeps its fallbacks. The family name `OpenDyslexic` is the name the licence reserves; using the unmodified files under their own name is what the licence allows.

`base.css` loses its `@import`. `index.html` loses the two `preconnect` links and its comment. `tokens.css` keeps its stacks; only its stale comment is corrected (it now says that VT323, Nunito and OpenDyslexic are self-hosted in `fonts.css`).

What I found (read from the repository, not assumed):
- `web/src/styles/base.css` line 5 imports `https://fonts.googleapis.com/css2?family=VT323&family=Nunito:wght@600;700`, and `index.html` preconnects to `fonts.googleapis.com` and `fonts.gstatic.com`. So both fonts come from Google. Online, every load sends the visitor's IP address and `Referer` to Google; offline, the fonts would not load at all (the browser HTTP cache is not reliable), and the worker's rule "other origins are never cached" means the precache cannot hold them.
- This conflicts with product.md kid-safety rule 2 ("no third-party trackers in the client bundle"), with the comment in `tokens.css`, and it is the wrong direction for a children's app. Self-hosting solves the offline need and the privacy problem together.
- Licences (confirmed by the human, who placed the files and wrote `web/src/assets/fonts/SOURCES.md`): VT323 and Nunito are SIL OFL 1.1 with no reserved name (Latin woff2 files from `@fontsource/vt323@5.3.0` and `@fontsource/nunito@5.3.0`). OpenDyslexic is SIL OFL 1.1 WITH Reserved Font Name "OpenDyslexic", so we use the author's own `OpenDyslexic-Regular.woff2` and `OpenDyslexic-Bold.woff2` unmodified (commit `1824da5c…` of antijingoist/opendyslexic), never a subset. The OFL texts travel with the files.
- `--font-dyslexia` names `OpenDyslexic` but, before this spec, no file for it existed anywhere in the repository, so the "dyslexia-friendly font" switch did nothing useful on most phones. That is not honest, so this spec bundles the font (PWA-3.5).
- The key legends use arrows and a lock emoji that come from the system font; nothing to host.

## 8. Manifest, icons and `index.html`

### 8.1 `web/public/manifest.webmanifest`

```json
{
  "name": "Spellbound",
  "short_name": "Spellbound",
  "description": "A free spelling practice app for children aged 6 to 10. A friendly ghost helps you learn to spell.",
  "lang": "en",
  "id": "/",
  "start_url": "/",
  "scope": "/",
  "display": "standalone",
  "orientation": "portrait",
  "background_color": "#1A0A2E",
  "theme_color": "#1A0A2E",
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
    { "src": "/icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" },
    { "src": "/icons/icon.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any" }
  ]
}
```

`orientation: portrait` only locks installed phone and tablet windows; a laptop browser tab is not affected.

### 8.2 `index.html` head additions

```html
<link rel="manifest" href="/manifest.webmanifest" />
<link rel="icon" type="image/svg+xml" href="/icons/icon.svg" />
<link rel="icon" type="image/png" sizes="192x192" href="/icons/icon-192.png" />
<link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png" />
<meta name="mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-title" content="Spellbound" />
<meta name="apple-mobile-web-app-status-bar-style" content="black" />
```

`black` (not `black-translucent`) keeps the page below the status bar, so no safe-area work is needed.

### 8.3 The ghost icon

Two SVG files, viewBox `0 0 512 512`, hand-written, no `<text>`, no `<image>`, no `href`, no emoji, no gradients that need a browser (flat fills and simple shapes):

- `icon.svg` (any): a rounded-square shell (`rx` about 96) in `#E8650A`, a lighter top-left edge `#FF8C3A`, a darker bottom edge `#C4500A`; a black `#0A0A0A` LCD window in the upper two thirds with a few faint scan lines; inside it the ghost: pale `#E8F4FF` body (the same colour family as `GhostDisplay`), wavy hem, two round dark eyes with highlights, one slightly bigger than the other (goofy, friendly), a small smile, a soft phosphor-green `#6EFF6E` glow ring behind it; below the LCD, a row of three or four cream `#F5E6D0` keycaps with `#D4C4A8` lower edges. Transparent corners.
- `icon-full-bleed.svg` (maskable and Apple): the same drawing with the orange background filling the full 512 × 512 square, and the whole drawing scaled down about the centre so every visible shape is inside the circle of radius 204.8 (80 % diameter). The Apple icon is rendered from this file, so it has no transparent pixel.

Both are checked by P13 (no forbidden elements, no non-ASCII emoji code points, no external reference) and by the human (task 15: look at the PNGs and at the maskable preview). Nothing is copied from the 1978 toy: no name, no lettering, no logo, no product art.

### 8.4 `make-icons.ts`

For each target `{ svg, size, out }`: `new Resvg(svgText, { fitTo: { mode: 'width', value: size }, font: { loadSystemFonts: false } }).render().asPng()` and write `web/public/icons/<out>`. It also copies `scripts/pwa/icons/icon.svg` to `web/public/icons/icon.svg`. It prints the four names and byte sizes. Targets: `icon-192.png` (192, from `icon.svg`), `icon-512.png` (512, `icon.svg`), `icon-maskable-512.png` (512, full-bleed), `apple-touch-icon.png` (180, full-bleed).

## 9. Registration (`web/src/lib/sw-register.ts`)

```ts
export type SwRegisterDeps = {
  prod: boolean;                                   // import.meta.env.PROD
  secure: boolean;                                 // window.isSecureContext
  serviceWorker: { register(url: string, opts: { scope: string; updateViaCache: 'none' }): Promise<unknown> } | undefined;
  readyState: () => DocumentReadyState;
  onLoad: (fn: () => void) => void;                // window 'load', once
  whenIdle: (fn: () => void) => void;              // requestIdleCallback, else setTimeout 2000
  warn: (message: string) => void;
};
export function registerServiceWorker(deps: SwRegisterDeps): void;     // never throws, never returns a promise that can reject
export function defaultSwRegisterDeps(): SwRegisterDeps;               // reads the real window / navigator
```

Algorithm: if `!prod || !secure || serviceWorker === undefined` return. Otherwise `run = () => deps.whenIdle(() => { try { void deps.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => deps.warn(FIXED)); } catch { deps.warn(FIXED); } })`; if `readyState() === 'complete'` call `run()`, else `onLoad(run)`. `FIXED` is `'Spellbound: offline support is not available.'`. The body of `registerServiceWorker` itself is wrapped in `try/catch`. The function never listens for `updatefound` or `controllerchange` and never calls `update()`.

`main.ts` ends with `registerServiceWorker(defaultSwRegisterDeps());`. Under `vite dev` `import.meta.env.PROD` is `false`, so nothing happens and `/sw.js` is never requested. `vite preview` serves the production build, so the worker registers there (that is how the human tests it).

## 10. Offline-aware features

### 10.1 `online-status.ts`

```ts
export type OnlineStatus = {
  isOffline(): boolean;                              // navigator.onLine === false
  subscribe(listener: (offline: boolean) => void): () => void;   // returns the unsubscribe
  destroy(): void;                                   // removes the window listeners; idempotent
};
export function createOnlineStatus(deps: {
  nav: { readonly onLine?: boolean } | undefined;
  target: { addEventListener(t: 'online' | 'offline', fn: () => void): void; removeEventListener(t: 'online' | 'offline', fn: () => void): void } | undefined;
}): OnlineStatus;
```

The two window listeners are added when the first subscriber arrives and removed when the last one leaves (so listener counts return to zero, as the toy-lifecycle tests expect). `isOffline()` is `nav?.onLine === false`. `main.ts` creates one default instance.

### 10.2 The voice of a custom word

`WordVoiceDeps` (in `web/src/audio/word-voice.ts`) gets one optional field, `isOffline?: () => boolean`. In `voiceCustomWord`, before step 1 of voice design 9.2: if `deps.isOffline?.() === true`, skip steps 1 to 4 (no `AbortController`, no timer, no `fetchClip`) and go to step 5 (speech, or `'none'`, or `'stale'` if `!isCurrent()`). In the engine, `setOnlineProbe(fn | null)` stores the probe and `speakEntry` passes it as `isOffline`. `main.ts` calls `engine.setOnlineProbe(online.isOffline)`. A buffer already decoded under `say:<word>` is checked first, as today, so a replay still works offline.

### 10.3 Snap a list

`snap-messages.ts` gets `offline: 'You are offline. Reading a photo needs the internet. You can type the words yourself.'`. `SnapListDeps` gets an optional `online?: Pick<OnlineStatus, 'isOffline' | 'subscribe'>`. In `SnapListScreen.ts`:
- `showCapture`: if `online.isOffline()`, show `MSG.offline` as the message, do not create the two file controls, keep "Type the words myself" and Back.
- The screen subscribes at mount and unsubscribes in its teardown. On a change while the stage is `capture`, it renders the capture stage again (message and controls follow the hint).
- `onFiles`: if `online.isOffline()` at that moment, make no request and show the capture stage with the message.
- While `busy`: on a change to offline, set a flag `abortedByOffline`, abort the running upload, and when its result arrives as `aborted` show the capture stage with `MSG.offline` and manual entry (not `MSG.cancelled`). All busy timers are cleared as for any other result.

A device with the hint `true` and a dead network keeps today's 45 s deadline and `network` message (PWA-7.4).

## 11. Error handling summary

| Situation | What happens | What the user sees |
|---|---|---|
| First visit, install still running | Toy runs from the network; install fetches the precache in the background | Nothing |
| Install fails (network drops, 30 s timeout, captive portal HTML, host fallback page, quota) | Install rejects; old worker and cache untouched; partial cache kept for resume | Nothing; the toy works as before. A retry happens at the next visit |
| New version deployed while the app is open | New worker installs, then waits | Nothing; the new version starts at the next launch |
| Next launch after an update | New worker activates, stale caches are deleted | The new version |
| Offline launch after one good visit | Shell and every file from the precache | The toy |
| Offline, Spell/Say It/Mystery with a built-in pack | Static clips from the precache | The normal voice |
| Offline, custom word | No `/api/say` request; browser voice at once (replay from buffer if decoded) | The browser voice |
| Offline, Snap a list | No request; message and manual entry | "You are offline. …" |
| Goes offline during an upload | Upload aborted; capture stage | "You are offline. …" |
| Online hint true, network dead | Existing limits (45 s, 6 s) | Existing messages |
| `serviceWorker` unsupported / private mode / register rejects | Ignored; one fixed `console.warn` | Nothing |
| Storage evicted by the browser | `serve` misses and goes to the network | Online: nothing; offline: the browser's offline page (see residual risks) |
| `/api/*` request | Bypass; never seen by worker code | Unchanged |

## 12. Correctness properties

All use fast-check unless stated. No network, no real caches, no real clock; the asset tests (P5, P13, P14) read committed files (D18).

**P1 — `/api/` is network-only** (`pwa-route.test.ts`): For any same-origin URL whose path is `/api`, starts with `/api/`, or is a disguised form (any letter case of `api`; any of its letters percent-encoded; `%2F` for the slash; extra or backslash slashes; `.`/`..` segments that resolve into it; double encoding; a path that is not valid percent-encoding), with any query and fragment, and for any method (including `GET`, `POST`, `PUT`, `DELETE`, `HEAD`, `OPTIONS`, `PATCH`, lower case) and any `navigate`/`hasRange`/precache set (even a set that wrongly contains `/api/x`): `routeRequest` returns `{ kind: 'network-only' }`. The reference is written from PWA-4.2, not copied from the code.

**P2 — Other origins and non-GET are never answered** (`pwa-route.test.ts`): For any URL on an origin that is not the worker's (other host, port, scheme, a `null`-like string, a malformed URL) and any method: `ignore`. For any same-origin URL not under `/api/` and any method that is not `GET`: `ignore`. For any request with `hasRange`: not `precache`. In all three cases the result is never `precache`.

**P3 — Precache answers only listed files** (`pwa-route.test.ts`): For any precache set and any URL: if the result is `precache` then its `key` is in the set, and `key` is either the URL path (with `/` mapped to `/index.html`) or `/index.html` for a navigation. For a non-navigation GET to a path not in the set the result is `ignore`. A navigation that is not under `/api/` gets `precache` with `/index.html` when the set has it. The result never depends on the query or the fragment.

**P4 — The plan lists the build, minus the excluded files** (`pwa-precache.test.ts`): For any list of files (arbitrary segments, some matching the excluded rules, some duplicated with the same or different hashes, some under `api/` in any letter case): (a) `urls` equals the reference "all paths minus the excluded rules of PWA-2.7, mapped to URL paths, sorted"; (b) no duplicates; (c) no entry for which `isApiPath` is true; (d) every entry starts with `/`; (e) `excluded` plus included equals the distinct input paths; (f) the result does not depend on the order of the input; (g) `totalBytes` is the sum of the included `bytes`; (h) `/index.html` is present when `index.html` is in the input.

**P5 — The real clip list** (`precache-real.test.ts`, reads the disk): Build the file list from `web/public/` (every file) and from the font files named by `fonts.css`, plus a stand-in `index.html`; run `planPrecache` with a stand-in hash. All 126 clip URLs (from `BUILT_IN_PACKS` words and a to z, and equal to the manifest list) are in `urls`; the five font files are in `urls`; `manifest.webmanifest` and the icon files are in `urls`; `audio/NOTICE.txt`, `audio/voice-manifest.json` and any `.md` are in `excluded`; `urls` has no `/api/` path. (Not property-based: it is one real case.)

**P6 — The cache name is a function of the contents** (`pwa-precache.test.ts`, with `node:crypto` SHA-256 as `hash`): (a) the same files in any order give the same name; (b) changing the `sha256` of one included file, or one included path, or adding or removing one included file, gives a different name; (c) changing, adding or removing only excluded files gives the same name; (d) the name matches `^spellbound-precache-[0-9a-f]{16}$`; (e) `hash` returning fewer than 16 hex characters or a non-hex string makes `planPrecache` throw. The reference for (b) compares the two names for many random mutations; a counter-example would need a SHA-256 collision on 16 hex characters.

**P7 — Cleanup is safe** (`pwa-route.test.ts`): For any list of cache names and any `current`: `staleCacheNames` never contains `current`, contains only names that start with `spellbound-precache-`, contains every such name other than `current`, and has no duplicates. Names such as `x-spellbound-precache-1`, `Spellbound-Precache-1`, `workbox-precache` and `spellbound` are never in it. `incompleteCacheNames` returns a subset of those names that excludes `current` and every name in `complete`.

**P8 — The response check** (`pwa-route.test.ts`): `isAcceptableResponse` is true only for status 200 and `ok`, type `basic`, not redirected, `contentLength` not `'0'`, and: for a key ending `.html`, a `text/html` type; for any other key, a type that does not start with `text/html` (any letter case, with parameters). Redirects, opaque types, 404, 500, a `text/html` answer for a `.mp3` key, and an empty answer are rejected.

**P9 — A failed or partial install changes nothing that works** (`sw-core.test.ts`, fake caches): For any scenario (a fetch that rejects, times out on the fake clock, returns a redirect, `text/html` for a non-HTML path, an empty body, a 404, or a `put` that throws, at any position in the list; with an existing complete cache of another name, and with none): the install rejects; every cache that had a marker before still exists with the same entries; no marker was written for this build; `delete` was never called with a name that has a marker or does not start with the prefix; no call to `skipWaiting` or `claim` happened. A second install with all fetches good then completes and fetches only the files that were missing. An install on a cache that already has the marker fetches nothing and writes nothing.

**P10 — The worker does not touch caches for bypassed requests** (`sw-core.test.ts`): For any sequence of requests decided by `decide` and served by `serve` (only for `precache` decisions, as the glue does): the fake `fetch` used by install is not called by them; no `put`, `delete` or `open` for a request decided `network-only` or `ignore`; `serve` never calls `put`; for a hit the bytes returned are the stored ones; for a miss `fetchNetwork` is called once and nothing is stored; `fetchNetwork` is never called with a URL under `/api/` (such a URL never reaches `serve`).

**P11 — Offline voice** (`word-voice.test.ts`): For any scenario with `isOffline() === true`: `fetchClip` is called 0 times, `clock.setTimeout` is called 0 times, and the outcome is `'speech'` if `hasSpeech()`, else `'none'`, and `'stale'` if `isCurrent()` is false; exactly one voice at most. With `isOffline` absent or `false`, the results of voice property P5 still hold unchanged. In the engine test: offline, a custom say word makes 0 fetcher calls, a decoded buffer replays, a built-in word still plays its clip.

**P12 — Updates cannot take over** (`sw-core.test.ts`, source check): The factory has no way to call `skipWaiting` or `clients.claim` (its deps do not provide them). A text test reads `sw.ts` and `sw-core.ts` and fails if either contains `skipWaiting`, `claim(`, `'message'`, `postMessage`, `BroadcastChannel`, `openWindow`, `showNotification`, `PushManager`, `SyncManager`, `periodicSync`, the whole word `sync` (`\bsync\b`; `async` is fine), `importScripts`. A second text test reads `web/src/**/*.ts` (not tests) and fails if any contains `controllerchange`, `updatefound`, `beforeinstallprompt` or `.update(`. Activation with any set of names deletes exactly `staleCacheNames`.

**P13 — The manifest and the page agree** (`pwa-assets.test.ts`, reads the disk): `manifest.webmanifest` has the fields of PWA-1.1 to PWA-1.4; `theme_color` and `background_color` equal `--bg` in `tokens.css` and the `theme-color` meta of `index.html`; `start_url` has no `?` or `#`; the maskable entry has `purpose` exactly `maskable`; every `src` exists in `web/public/`; the PNG files have the right IHDR size (192, 512, 512, 180); `index.html` has every tag of PWA-1.5. Both SVG sources have no `<text`, `<image`, `<script`, `href=`, `http`, no code point in the emoji ranges (U+1F000 to U+1FAFF, U+2600 to U+27BF, U+FE0F). (The brand-name rule, PWA-8.3, is not tested here: a test would have to contain the name. The human checks it in task 15.)

**P14 — No third-party fonts** (`fonts.test.ts`, reads the disk): No `.css` or `.html` file under `web/` (excluding tests) contains `fonts.googleapis.com`, `fonts.gstatic.com`, `@import url(http`, or any `http://` or `https://` in a `url(` or `href` that is a font or style host; every `url()` in `fonts.css` is a file that exists; `fonts.css` declares VT323 400, Nunito 600 and 700, and OpenDyslexic 400 and 700, all with `font-display: swap`, and the OpenDyslexic blocks have no `unicode-range`; each of the five font files and the three OFL files exists, and each of the five is referenced by a `url()` in `fonts.css`; `SOURCES.md` exists; `--font-dyslexia` in `tokens.css` still starts with `'OpenDyslexic'` and keeps `system-ui, sans-serif` as the end of the stack.

**P15 — Registration never breaks the toy** (`sw-register.test.ts`): For any `deps` (any combination of `prod`, `secure`, `serviceWorker` absent, present and throwing synchronously, present and rejecting, `readyState` `loading` or `complete`, `whenIdle` immediate or never): `registerServiceWorker` returns `undefined` and throws nothing, and no unhandled rejection happens. With `prod: false`, `secure: false` or no `serviceWorker`, `register` is called 0 times. When it is called, it is with exactly `('/sw.js', { scope: '/', updateViaCache: 'none' })`, only after the `load` condition and the idle callback. `warn` receives only the fixed text.

**P16 — The online status cleans up** (`online-status.test.ts`): For any sequence of subscribe, unsubscribe and destroy calls: `isOffline()` equals `nav.onLine === false` at the time of the call (and `false` without `nav`); the number of window listeners is 0 whenever there are 0 subscribers and after `destroy()`; a listener is called once per event with the current value; calling an unsubscribe or `destroy()` twice is harmless; no listener is called after its unsubscribe.

## 13. Deployment notes (for the human; nothing here is deployed by the spec)

There is one origin, `https://spellbound.cstsolution.com`. Caddy on our VPS serves `dist/` as static files and proxies `/api` to the Node (Hono) server on `127.0.0.1`. Cloudflare Pages is not used: the client calls `/api` on its own origin (`api-client.ts`). No server code changes. A `_headers` file is not created (it is a Pages feature); `_headers` and `_redirects` stay in the excluded list, which is harmless.

1. Caddy site block (adjust the paths and the port to the real ones):

   ```caddy
   spellbound.cstsolution.com {
       encode zstd gzip

       # 1. API first: any method, any path under /api goes to the Node server.
       #    The server reads the client address from X-Client-IP (guard rule 2),
       #    so Caddy must set it from its own view of the connection.
       handle /api/* {
           reverse_proxy 127.0.0.1:3001 {
               header_up X-Client-IP {client_ip}
           }
       }
       handle /api {
           reverse_proxy 127.0.0.1:3001 {
               header_up X-Client-IP {client_ip}
           }
       }

       # 2. Everything else is static files from dist/. No try_files fallback.
       handle {
           root * /srv/spellbound/dist

           # Worker, manifest and shell: always revalidate, or an update is seen late.
           @revalidate path /sw.js /manifest.webmanifest /index.html /
           header @revalidate Cache-Control "no-cache"

           # Hashed build output: never changes under the same name.
           @hashed path /assets/*
           header @hashed Cache-Control "public, max-age=31536000, immutable"

           # Unhashed files: one day. The install uses cache: 'no-cache', so a changed
           # file is never stored stale by the worker.
           @unhashed path /icons/* /audio/*
           header @unhashed Cache-Control "public, max-age=86400"

           @manifest path /manifest.webmanifest
           header @manifest Content-Type "application/manifest+json"

           file_server
       }
   }
   ```

   The `X-Client-IP` line is the one the server already expects. `{client_ip}` is Caddy's client address (it honours `trusted_proxies` when set; Caddy is the first hop here, so it is the TCP peer, and a client-sent `X-Client-IP` is overwritten by `header_up`). `handle` blocks are evaluated in order of appearance, and only the first match runs, so `/api` never reaches the static handler, for any method (this is the "`/api` before non-GET" order of PWA-4.2 and 4.3: the worker does not decide it, Caddy does).
2. `sw.js` and the shell must be revalidated; hashed assets are immutable. If `sw.js` is served with a long `max-age`, an update would not be seen; `updateViaCache: 'none'` already ignores the HTTP cache for the worker script itself, but the header keeps proxies and other browsers honest.
3. `/index.html` under Caddy: `file_server` answers a request for `/index.html` with a redirect to `./` (a 308 to `/`). The design already fetches `/` for the shell (D8), so the install never sees it. Check with `curl -sI https://spellbound.cstsolution.com/index.html` that the answer is a redirect; if it is not, nothing is lost.
4. A missing file must be a real 404. The block above has no `try_files` and no `rewrite` to `/index.html`, so `/audio/words/nothing.mp3` and `/assets/nothing.woff2` return 404 with a short body, never the shell. This matters twice: the install refuses an `text/html` answer for a non-HTML path (PWA-5.3), and a browser cache must never keep a stale HTML page under the name of a font or a clip. Do not add a single-page fallback to Caddy. The app has one page and no client-side routes; the worker answers any offline navigation with the shell by itself (PWA-2.4). Check: `curl -s -o /dev/null -w '%{http_code} %{content_type}\n' https://spellbound.cstsolution.com/audio/words/nothing.mp3` must print `404`.
5. Scope: `sw.js` is at the root, so its scope is `/`. No `Service-Worker-Allowed` header is needed. Do not move `sw.js` into a folder.
6. HTTPS only (Caddy gets and renews the certificate). Service workers do not run on plain HTTP. If the domain passes through Cloudflare's proxy (orange cloud), make sure nothing injects scripts into the page: Web Analytics auto-install, Rocket Loader and email obfuscation off; also no "Always Online" style rewriting. This is also required by the kid-safety rules (no trackers). Check by viewing the source of the served page (`curl -s https://spellbound.cstsolution.com/ | grep -i '<script'` must show only the one module script of the build) and that Cache Storage and the Network tab show no third-party host. If Cloudflare's proxy is on, also set its cache rule for `/sw.js` and `/index.html` to "bypass" or respect the origin headers.
7. `/api` reaches the VPS on the same origin as the page, as in item 1. The worker needs no change: a same-origin `/api/*` is bypassed, and a cross-origin one is ignored.
8. Manual checks, on a real phone and a laptop (task 23): Chrome DevTools, Application, Service Workers and Cache Storage (one `spellbound-precache-…` cache, no `/api` entry); tick Offline and reload; Network tab shows `/api/say` and `/api/wordlist` are not "from ServiceWorker"; Lighthouse installability; Android Chrome install; iOS Safari Add to Home Screen; then the update test of task 24. Before any of that, the local check of task 25 (`vite preview`, stop the server, reload) proves the worker itself.

## 14. Things for the human

1. Run `npm install` (it brings `@resvg/resvg-js` 2.6.2, exact) and `npm run pwa:icons`; look at the PNGs and the maskable preview, commit them (task 15).
2. Run `npm run typecheck`, `npx vitest --run` and `npm run build`; read the printed size (tasks 9, 12, 22).
3. Run the local offline test with `vite preview` (task 25).
4. Put the Caddy block of section 13 in place, check the redirect, the 404 behaviour, `X-Client-IP` and the script injection (tasks 23, 24).
5. (Done) The fonts, their licences and `SOURCES.md` (task 3).

## 15. Residual risks (accepted)

- The very first visit is not offline-ready until the next launch (D11). A child who leaves before the install finishes gets it at the next visit.
- A browser may evict the cache under storage pressure; the worker then falls back to the network and offline will show the browser's own page. Safari can clear script-written data of sites not used for a week, but not for an app added to the home screen.
- An app that is never fully closed (an iOS home-screen app left in the background) keeps its old version until it is closed. That is the price of "never takes over in the middle of a round".
- Install does not verify the downloaded bytes against the build hashes (D7). A host that rewrites a file would be cached as rewritten, but would still be self-consistent.
- `navigator.onLine` can say `true` on a network that goes nowhere (a captive portal or a dead Wi-Fi). The existing 45 s and 6 s limits then apply (D14).
- The browser's HTTP cache may keep `/api/say` answers (D20), and offline a custom word that was heard before might even play from it if the fetch were allowed. The spec skips the fetch offline, as requested.
- The icon art is checked by the tests only for forbidden content; whether it looks right in the maskable shapes is a human check.

## 16. Implementation notes (where the code departs from the text above)

1. **Busy abort (10.3).** The screen does not keep an `abortedByOffline` flag. On a change to offline while the stage is `busy` it aborts the upload and shows the capture stage at once, as the Cancel button does; the late `aborted` result is dropped by the existing `ctrl.signal.aborted` check. The behaviour is the one PWA-7.3 asks for (no wait, offline message, not the Cancel message), and it also covers the downscale step, which has no result to wait for.
2. **SVG namespace (P13).** The icon test removes the one `xmlns="http://www.w3.org/2000/svg"` attribute before it looks for `http`. An SVG file needs that attribute to be rendered by the browser and by resvg.
3. **Full-bleed icon (8.3).** The maskable and Apple icon has the LCD, the ghost and three smaller keys, all inside the safe circle, but not the shell bevel (the mask cuts it away anyway).
4. **Snap tests.** The offline cases are in `SnapListScreen.offline.test.ts`, next to `SnapListScreen.test.ts`, not inside it.
5. **Icon files and tests.** `web/public/icons/icon.svg` is written with the sources; the four PNG files come from `npm run pwa:icons` (task 15). Until then `pwa-assets.test.ts` ("icon files" and "names only files that exist") fails on purpose.
