# Requirements: pwa-offline

Spellbound is described as an offline-first PWA, but today it has no web manifest and no service worker, and its two fonts come from a third-party host. Its "dyslexia-friendly font" switch also loads no font file. This spec makes the app installable and makes it open and play with no network after one visit. Network-only features (Snap a list, the `/api/say` voice of a custom word) say so kindly. An update never interrupts a child.

This spec covers:
- the web manifest, the icons (SVG source and generated PNG), and the iOS meta tags (Part A),
- a small hand-written service worker: a precache made at build time from the real build output, a pure routing rule, a safe install, a safe update, and cleanup (Part B),
- self-hosting the fonts (VT323, Nunito and OpenDyslexic) so they work offline and no request goes to a third party (Part C),
- registration of the worker in the production build only (Part D),
- the offline-aware behaviour of Snap a list and of the voice of a custom word (Part E),
- the build step, the tests, the deployment notes and the steering amendments (Part F).

It does not cover: any change to the server, the guard, `/api/*` routes or the practice engine; new word packs; a "you have an update" screen; push notifications, background sync or any analytics; caching of custom-word voices or photos; sharing lists by link.

Conventions: EARS keywords (WHEN, WHILE, IF, WHERE, THE system SHALL) in capitals. IDs are `PWA-n.m`.
- *Build output*: the folder `dist/` that `vite build web` writes (it includes the copy of `web/public/`).
- *Precache*: the one cache the worker fills at install, with every file of the build output except the excluded ones (PWA-2.7).
- *Current cache*: the cache whose name belongs to the build the running worker was made from.
- *Shell*: `index.html`.
- *Route decision*: what the worker does with one request: `precache` (answer from the precache), `network-only` (never answered or stored by the worker; for `/api/`), or `ignore` (not the worker's business).
- *Bypass*: the worker does not call `respondWith`, so the browser handles the request as if no worker existed. `network-only` and `ignore` are both bypasses.
- *Offline hint*: `navigator.onLine === false`. It is a hint only: `true` does not prove there is a network.
- *Next launch*: the next time the app is opened after every window or tab of it was closed.

Related: `docs/BRIEF.md` (architecture: "static PWA … offline once loaded"); `.kiro/steering/product.md` (kid-safety rules 1 to 3, trademark rule, accessibility); `.kiro/steering/tech.md` (stack, folder layout, dependency rule, test rules, AI endpoint guard); `.kiro/steering/design.md` (colour tokens, typography, sound rules); `.kiro/specs/voice` (VOICE-7.4, VOICE-9, D14); `.kiro/specs/snap-a-list` (SNAP-1.8, SNAP-4.4, the 45 s deadline); `.kiro/specs/mystery-word` (spec style).

---

## PWA-1 Installable (Part A)

**PWA-1.1** THE app SHALL have a web manifest at `web/public/manifest.webmanifest` (served as `/manifest.webmanifest`) and `web/index.html` SHALL link it with `<link rel="manifest" href="/manifest.webmanifest">`. The manifest SHALL have: `name` `Spellbound`, `short_name` `Spellbound`, a `description`, `lang` `en`, `id` `/`, `start_url` `/`, `scope` `/`, `display` `standalone`, `orientation` `portrait`, `background_color` and `theme_color` both equal to the `--bg` token of `web/src/styles/tokens.css` (`#1A0A2E`) and equal to the `theme-color` meta tag of `index.html`.

**PWA-1.2** THE manifest `start_url` SHALL carry no query string, no identifier and no tracking value.

**PWA-1.3** THE manifest SHALL list these icons, and every file it names SHALL exist in `web/public/`:
- a 192 × 192 PNG and a 512 × 512 PNG with `purpose` `any`,
- a 512 × 512 PNG with `purpose` `maskable` as its own entry (never `any maskable` on one entry),
- the SVG source as an entry with `sizes` `any` and `purpose` `any`.

**PWA-1.4** THE manifest SHALL NOT contain `shortcuts`, `share_target`, `protocol_handlers`, `file_handlers`, `related_applications`, `prefer_related_applications` or `screenshots`.

**PWA-1.5** `web/index.html` SHALL have: `<link rel="apple-touch-icon">` to a 180 × 180 PNG; `<link rel="icon">` entries for the SVG and for a PNG; `<meta name="apple-mobile-web-app-capable" content="yes">`; `<meta name="mobile-web-app-capable" content="yes">`; `<meta name="apple-mobile-web-app-title" content="Spellbound">`; and `<meta name="apple-mobile-web-app-status-bar-style" content="black">`. The existing `theme-color` meta tag SHALL stay.

**PWA-1.6** THE icon SHALL be our own ghost, drawn in the toy's style (steering design.md: orange shell `#E8650A` with `#FF8C3A` highlight and `#C4500A` shadow, black LCD window, cream keycaps `#F5E6D0`, a friendly slightly goofy ghost). The ghost SHALL be kind, never scary. The icon SHALL NOT use an emoji glyph, a `<text>` element, an embedded raster image or an external reference, and SHALL NOT use anything from the 1978 talking spelling toy: no brand name, logo, lettering or product art.

**PWA-1.7** THE art SHALL be kept as SVG source files in `scripts/pwa/icons/`: one for the `any` icons (rounded shell tile with transparent corners) and one full-bleed for the maskable and Apple icons. In the full-bleed file ALL visible art SHALL be inside the central circle whose diameter is 80 % of the width (the maskable safe zone) and the background SHALL fill the whole square. A copy of the `any` source SHALL be in `web/public/icons/icon.svg`.

**PWA-1.8** THE repository SHALL provide `npm run pwa:icons`, run by a human. It SHALL read the SVG sources and write exactly these files in `web/public/icons/`: `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` (180 × 180, from the full-bleed source, no transparent pixel). It SHALL need no network and no system font, and the same input SHALL give the same bytes. The PNG files and the SVG sources SHALL be committed.

**PWA-1.9** THE app SHALL NOT show its own install prompt, banner, button or reminder, and SHALL NOT listen for `beforeinstallprompt`. Installing is left to the browser's own menu.

## PWA-2 Offline after the first visit (Part B)

**PWA-2.1** WHEN the child or parent has opened the app once online, and the service worker has finished installing, and the app is then opened with no network, THE app SHALL show the toy and SHALL play Spell, Say It and Mystery Word with every built-in pack.

**PWA-2.2** THE precache SHALL contain all 126 voice clips (100 word clips and 26 letter clips named by `web/public/audio/voice-manifest.json`), so every word and letter of all five built-in packs can be heard offline.

**PWA-2.3** THE following SHALL work offline with no change to their code: custom packs already saved on the device, practice progress, settings (reduced motion, quiet mode, dyslexia font), the grown-ups area, saved lists and the Progress section. They live in `localStorage` and IndexedDB and need no network.

**PWA-2.4** WHEN any same-origin navigation request (a page load, a reload, a launch from the home screen) for a path that is not under `/api/` is made, THE worker SHALL answer with the cached shell. The app has one page and no client-side routes.

**PWA-2.5** FOR a same-origin `GET` whose path is in the precache, THE worker SHALL answer from the precache first. IF the entry is missing, THE worker SHALL let the request go to the network and SHALL NOT store the result (no runtime caching).

**PWA-2.6** Every font the toy loads SHALL be in the precache (PWA-3).

**PWA-2.7** THE precache SHALL contain every file of the build output EXCEPT these (the *excluded files*):
- `sw.js` itself,
- any file ending in `.map`,
- any file ending in `.md`,
- `_headers` and `_redirects` (host configuration),
- `.DS_Store`,
- `audio/NOTICE.txt` and `audio/voice-manifest.json` (build and attribution files that the app never loads),
- any path under `api/`.

**PWA-2.8** THE worker SHALL NOT take control of the page that registered it. After the very first visit the app is offline-ready from the next launch (PWA-5.5). THE app SHALL NOT claim a promise it cannot keep: nothing in the UI says "ready for offline".

**PWA-2.9** THE total size of the precache SHALL be at most 4 MiB. The build SHALL fail if it is larger.

**PWA-2.10** IF storing an entry fails (for example, the storage quota is full), THEN the install SHALL fail (PWA-5.4) and the toy SHALL work as it does online. THE failure SHALL NOT be shown to the child.

## PWA-3 Fonts (Part C)

**PWA-3.1** THE app SHALL NOT request any font, style sheet or other file from a third-party host. The `@import url('https://fonts.googleapis.com/…')` line in `web/src/styles/base.css` and the `preconnect` links to `fonts.googleapis.com` and `fonts.gstatic.com` in `web/index.html` SHALL be removed.

**PWA-3.2** THE fonts VT323 (weight 400), Nunito (weights 600 and 700) and OpenDyslexic (Regular 400 and Bold 700) SHALL be served from our own origin as `woff2` files, declared with `@font-face` in `web/src/styles/fonts.css` with `font-display: swap`. VT323 and Nunito use the Latin `unicode-range`. OpenDyslexic SHALL have NO `unicode-range`. The files SHALL be in `web/src/assets/fonts/` so the build emits them with content-hashed names and the precache lists them. The five file names are exactly: `vt323-latin-400-normal.woff2`, `nunito-latin-600-normal.woff2`, `nunito-latin-700-normal.woff2`, `OpenDyslexic-Regular.woff2`, `OpenDyslexic-Bold.woff2`.

**PWA-3.3** EACH font SHALL be used within its licence. All three are published under the SIL Open Font License 1.1. VT323 and Nunito reserve no font name. OpenDyslexic reserves the name "OpenDyslexic", so its two files SHALL be the author's own files, unmodified (not subset, not converted, not renamed). THE repository SHALL contain the licence text and the copyright line of each font next to its files (`web/src/assets/fonts/OFL-VT323.txt`, `OFL-Nunito.txt`, `OFL-OpenDyslexic.txt`) and `SOURCES.md` with where each file came from. The fonts SHALL not be sold on their own. The README credits section SHALL name all three fonts and their licence, and SHALL say the OpenDyslexic files are unmodified. (The human confirmed the licences and placed the files; task 3 is done.)

**PWA-3.4** THE font stacks in `tokens.css` (`--font-lcd`, `--font-ui`) SHALL keep their fallbacks, so text is readable while a font loads.

**PWA-3.5** THE dyslexia-friendly switch SHALL really change the font. `--font-dyslexia` SHALL keep its name and its fallbacks (`'OpenDyslexic', 'Lexend', 'Comic Sans MS', system-ui, sans-serif`). Because `fonts.css` declares the family `OpenDyslexic` (Regular 400, Bold 700), the browser loads the file only when the switch is on and some text uses the family; with the switch off, no OpenDyslexic file is requested. THE worker SHALL precache both files (PWA-2.7 already includes them) so the switch works offline.

**PWA-3.6** A test SHALL fail if any CSS or HTML file under `web/` contains an `http://` or `https://` reference to a font or style host (`fonts.googleapis.com`, `fonts.gstatic.com`, or any `@import url(http…`), if a `url()` in `fonts.css` names a file that does not exist, or if any of the five font files of PWA-3.2 or the three licence files is missing or is not referenced (the five by `fonts.css`).

## PWA-4 What the worker may touch (Part B, hard rules)

**PWA-4.1** EVERY request the worker sees SHALL be decided by one pure function of `{method, url, origin, navigate, hasRange, precache set}` that returns `precache`, `network-only` or `ignore` (design 4.1). The worker SHALL NOT decide anything in any other place.

**PWA-4.2** FOR any request to the app's own origin whose path is `/api` or is under `/api/`, whatever the method, query, fragment or letter case, THE decision SHALL be `network-only`. A path that cannot be percent-decoded SHALL be treated as an `/api/` path. The check SHALL also catch `/%61pi/…`, `/api%2F…`, `//api/…` and `/api\…`.

**PWA-4.3** FOR any request whose origin is not the app's own origin, THE decision SHALL be `ignore`. FOR any same-origin request that is not under `/api/` and whose method is not `GET`, THE decision SHALL be `ignore`. FOR any request with a `Range` header, THE decision SHALL be `ignore`.

**PWA-4.4** FOR `network-only` and `ignore`, THE worker SHALL bypass: it SHALL NOT call `respondWith`, SHALL NOT read any cache, and SHALL NOT write any cache. So the device token, the photo of a word list and every `/api/say` response never pass through worker code or its caches.

**PWA-4.5** THE worker SHALL NOT cache at run time. It SHALL write to a cache only in the install step, only the precache entries and the completion marker (PWA-5.3).

**PWA-4.6** THE precache list SHALL contain no path under `/api/`, whatever the build output holds.

**PWA-4.7** THE worker SHALL make no network request of its own except the fetch of each precache URL at install. It SHALL NOT use push, notifications, background sync, periodic sync, `postMessage`, `BroadcastChannel`, `clients.openWindow` or any analytics call, and SHALL NOT listen for a `message` event.

## PWA-5 Install, update and cleanup (Part B)

**PWA-5.1** THE precache list and the cache name SHALL be made at build time, from the real build output, by a pure function (design 4.2) and written into `dist/sw.js`. Nothing is listed by hand.

**PWA-5.2** THE cache name SHALL be `spellbound-precache-` followed by 16 lowercase hex characters made from the content hashes of the precached files and their paths. The same contents SHALL give the same name (also when the files are listed in another order), and any change of a path or of the contents of one precached file, or adding or removing one, SHALL give a different name. Excluded files SHALL NOT change the name.

**PWA-5.3** AT install, THE worker SHALL fetch each precache URL with `cache: 'no-cache'` (revalidate, so a stale browser copy cannot be stored), at most 4 at a time, each with a 30 s limit. IT SHALL store a response only if it has status 200, is not a redirect, comes from our own origin, is not empty, and (for a path that is not `.html`) is not `text/html`. WHEN every entry is stored, it SHALL write the completion marker last. Only then SHALL the install succeed. IF the cache with this name already exists, THE worker SHALL keep its good entries and fetch only the missing ones, so a later attempt resumes.

**PWA-5.4** IF any fetch fails, times out, is refused by PWA-5.3, or a store fails, THEN the install SHALL fail. A failed install SHALL leave the working version as it is: the active worker, its cache and its pages SHALL not change, and the install SHALL NOT delete the current cache or any cache that has a completion marker. AT the start of an install THE worker SHALL remove its own caches that have no completion marker and are not the cache of this build.

**PWA-5.5** A new worker SHALL NOT call `skipWaiting` and SHALL NOT call `clients.claim`. It SHALL wait until no page of the old version is open and take over at the next launch. THE app SHALL NOT reload, navigate or show a message because of an update, SHALL NOT listen for `controllerchange` or `updatefound`, and SHALL NOT take over in the middle of a round.

**PWA-5.6** WHEN a new worker activates, THE worker SHALL delete every cache whose name starts with `spellbound-precache-` and is not the current cache, and SHALL NOT delete any other cache.

**PWA-5.7** THE registration SHALL use `updateViaCache: 'none'` so the browser checks for a new `sw.js` without the HTTP cache. THE app SHALL NOT poll for updates and SHALL NOT call `registration.update()`.

## PWA-6 Registration (Part D)

**PWA-6.1** THE app SHALL register the worker only in the production build (`import.meta.env.PROD`), only in a secure context, and only if `navigator.serviceWorker` exists. Under the Vite dev server it SHALL do nothing and make no request for `sw.js`.

**PWA-6.2** THE app SHALL register after the window `load` event and when the browser is idle, so the first lesson does not compete with the download of the precache. The script SHALL be `/sw.js` with scope `/`.

**PWA-6.3** ANY failure of registration (no support, private mode, a rejected promise, a thrown error) SHALL be ignored: no error screen, no thrown error, no unhandled rejection, no change to the toy. At most one fixed `console.warn` line SHALL be written, with no error detail.

**PWA-6.4** THE registration call SHALL be the last line of `main.ts`. It SHALL NOT be awaited by anything the toy needs.

## PWA-7 Offline-aware features (Part E)

**PWA-7.1** THE app SHALL have one small online-status module that answers "is the offline hint set?", lets a screen subscribe to changes (the `online` and `offline` events), and removes its listeners when the subscription ends. IF `navigator` does not exist, it SHALL say "not offline".

**PWA-7.2** WHILE the offline hint is set, THE Snap a list capture stage SHALL show this plain message: `You are offline. Reading a photo needs the internet. You can type the words yourself.` THE "Take a photo" and "Choose a photo" controls SHALL NOT be offered, and "Type the words myself" SHALL stay. WHEN the hint clears, the controls SHALL come back.

**PWA-7.3** IF the offline hint is set when a photo is chosen, THEN no request SHALL be made and the message of PWA-7.2 SHALL show. IF the hint becomes set while the upload is running, THEN the upload SHALL be aborted at once and the capture stage SHALL show the message of PWA-7.2 with manual entry available. The screen SHALL NOT wait for the 45 s deadline and SHALL NOT show the Cancel message for this.

**PWA-7.4** WHEN the offline hint is not set but the network is dead or slow, THE existing behaviour SHALL stay: the busy lines, the 45 s deadline, the `network` and `timeout` messages (SNAP-4.4).

**PWA-7.5** WHILE the offline hint is set, THE voice of a custom word SHALL NOT request `/api/say`. IT SHALL go straight to the existing browser-voice fallback without starting the 6 s timer. Built-in words and letters SHALL NOT change (they use the static clips, which the worker serves). A custom word whose clip was already decoded in this session SHALL still replay from its buffer. Quiet-mode rules (VOICE-9.8) SHALL NOT change.

**PWA-7.6** THE new text SHALL be simple English, kind, without idioms, and SHALL NOT contain the words "error" or "failed".

**PWA-7.7** THE toy screen SHALL NOT show an offline badge, banner or sound. Only the screens that need the network say so, at the moment they are used.

**PWA-7.8** `web/src/lib/api-client.ts`, the server, the guard and the practice engine SHALL NOT change. The offline check lives in the callers (`word-voice.ts`, the engine, `SnapListScreen.ts`).

## PWA-8 Privacy and safety

**PWA-8.1** THE feature SHALL add no analytics, no telemetry, no push, no background sync and no third-party host to the client bundle (steering product.md kid-safety rules 1 to 3 and 5 stay).

**PWA-8.2** THE manifest, the icons, the worker and the build output SHALL contain no personal data and no identifier of a child or a device.

**PWA-8.3** THE brand name of the 1978 talking spelling toy SHALL NOT appear in any file of this feature: manifest, icon art, scripts, comments, tests, docs.

**PWA-8.4** The browser's own HTTP cache may keep a `/api/say` answer because of its `Cache-Control: private, max-age=2592000` header (VOICE-7.4). That is the browser's behaviour and not the worker's. This spec SHALL NOT change it.

## PWA-9 Build and tests (Part F)

**PWA-9.1** `npm run build` SHALL run `vite build web` and then `tsx scripts/pwa/build-sw.ts`. The second step SHALL walk `dist/`, hash each file with SHA-256, make the plan with the pure function, check the build (PWA-9.2), bundle `web/src/sw/sw.ts` into `dist/sw.js` with the plan baked in, and print the file count, the byte total and the cache name. On any failed check it SHALL exit non-zero and SHALL NOT leave a `dist/sw.js`.

**PWA-9.2** THE build check SHALL fail if: `index.html` is missing; any of the 126 clips is missing; fewer than five `.woff2` files are named by the `dist` CSS or any of them is not in the plan (VT323, Nunito 600, Nunito 700, OpenDyslexic Regular, OpenDyslexic Bold; checked through `fonts.css` in `dist`); `manifest.webmanifest` or any icon it names is missing; the plan contains a path under `/api/`; `dist` CSS or HTML names a third-party font host; or the total is over 4 MiB.

**PWA-9.3** THE pure parts SHALL be in `shared/logic/` with fast-check property tests: `pwa-route.ts` (routing, cleanup names, response check) and `pwa-precache.ts` (plan, name, exclusions). They SHALL have no I/O, no timers, no DOM, no hashing implementation (the hash function is passed in) and SHALL import nothing from `web/` or `server/`.

**PWA-9.4** THE worker logic SHALL be in `web/src/sw/sw-core.ts`, a factory over injected dependencies (cache storage, fetch, timers, plan), with a thin `web/src/sw/sw.ts` that only connects it to the browser events. It SHALL be tested with a fake cache storage and no browser.

**PWA-9.5** NO test SHALL use the network, a browser, a real `CacheStorage`, real timers longer than a few ms, or `Math.random`. The tests that read committed files (the font and manifest tests, and the real clip list test) are asset tests like the voice spec's D14; each says so in its header comment.

**PWA-9.6** A test on the real clip list SHALL build the file list from `web/public/` and from the font files named by `fonts.css`, make the plan, and check that all 126 clips and the font files are in `urls`.

**PWA-9.7** TypeScript strict, no `any`, named exports only, `kebab-case.ts` files. The only new dependency SHALL be one dev dependency for the PNG step, pinned to an exact version (design D9). No runtime dependency SHALL be added.

## PWA-10 Deployment and steering (Part F)

**PWA-10.1** THE app SHALL be served from one origin, `https://spellbound.cstsolution.com`: Caddy on our VPS serves `dist/` and proxies `/api` to the Node server on `127.0.0.1`. Cloudflare Pages is not used. THE design SHALL give the deployment notes for the human (design section 13) as Caddy configuration: the cache headers for `sw.js`, the manifest, the shell and the hashed assets; the scope; what `/index.html` and a missing file return (a missing file SHALL be a real 404, never the shell, so a stale HTML page cannot be stored as a font or a clip); the `/api` route with `header_up X-Client-IP {client_ip}`; and the check that nothing injects scripts into the page. No `_headers` file SHALL be created. No server code SHALL be changed.

**PWA-10.2** THE steering SHALL be amended in the first task: `tech.md` folder layout (`web/src/sw/`, `web/public/icons/`, `scripts/pwa/`), a short "Offline" note, and the hosting row (Caddy on the VPS, not Cloudflare Pages); `docs/BRIEF.md` and `README.md` say the same about hosting; `design.md` typography line "VT323 (Google Fonts)" becomes "VT323 (self-hosted woff2)" and the same for Nunito and OpenDyslexic; the stale comment in `tokens.css` about third-party fonts is corrected.

**PWA-10.3** Agents cannot edit `.kiro/hooks`. No hook is part of this spec.

**PWA-10.4** AFTER the build, the human SHALL run a real offline test in a browser with `vite preview` (tasks.md, task 25): load the page, reload it so the worker controls the page, stop the server, reload again, and play. This is the check that the whole feature works; no automated test can replace it.

## Out of scope

- A visible "update available" or "ready for offline" message (PWA-2.8, PWA-5.5).
- Caching custom-word voices or any `/api/*` answer in the worker or in IndexedDB.
- Subsetting, converting or modifying the OpenDyslexic files (its licence reserves the name; PWA-3.3).
- The Vietnamese subset of the fonts (the interface is English; custom words are `[A-Za-z'-]`).
- Splash screens for iOS, screenshots, shortcuts, share target.
- Deployment to production (the human does it with the notes).
