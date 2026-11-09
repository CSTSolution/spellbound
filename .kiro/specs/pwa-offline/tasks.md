# Tasks: pwa-offline

Complete in order; later tasks depend on earlier ones. Each task names its tests. Property IDs (`P1`…`P16`) are in `design.md` section 12. Requirement refs are `PWA-n.m`.

The agent cannot run commands. At each **Checkpoint**, the human runs `npm run typecheck` and `npx vitest --run` (and, where named, `npm run build`) and sends back any failures. Some tasks are for the human only (fonts, icons, deployment).

Rules for every task: TypeScript strict, no `any`, named exports only, `kebab-case.ts` files (components `PascalCase.ts`), no test may call the network, a browser, a real `CacheStorage`, real timers longer than a few ms, or `Math.random`. Never use the brand name of the 1978 talking spelling toy. Do not add runtime dependencies; the only new dependency is the one dev dependency of task 14. Do not touch `.env` files, `.git`, `node_modules`, `server/` or `docs/KIRO-LOG.md`. Do not change `web/src/lib/api-client.ts`, the practice engine, the guard or any server route (PWA-7.8). Agents cannot edit `.kiro/hooks`.

---

## Phase 0: Checks and steering

- [x] **1. Check the environment (answered by the human; nothing is installed in this task)**
  Answers: (a) `@resvg/resvg-js` exactly `2.6.2` (MPL-2.0, dev dependency only), arm64 Mac; (b) `web/public/audio` is 1,020 KB, `dist/assets` is 104 KB (CSS 17 KB, JS 84 KB), fonts add about 261 KB; the 4 MiB limit stays (design 6.1); (c) VT323 and Nunito are OFL with no reserved name; OpenDyslexic is OFL with Reserved Font Name "OpenDyslexic", so its files are used unmodified (PWA-3.3); (d) one origin: Caddy on the VPS serves `dist/` and proxies `/api` to Node on `127.0.0.1`; Cloudflare Pages is not used (design 13); (e) answered by (d): check script injection at deployment (task 23).
  → Refs: PWA-1.8, PWA-3.3, PWA-9.7, PWA-10.1.

- [x] **2. Steering and doc amendments**
  Edit, with the wording of the requirements:
  1. `.kiro/steering/tech.md`: add `web/src/sw/`, `web/public/icons/` and `scripts/pwa/` to the folder layout; add a short "Offline" note under the coding conventions: the worker never answers or stores `/api/`, never runs in dev, never takes over mid-session (PWA-4, PWA-5.5, PWA-6.1). Change the Hosting row from Cloudflare Pages to "Caddy on our VPS (static `dist/` + `/api` proxy, one origin)".
  2. `.kiro/steering/design.md`: in Typography, "`VT323` (Google Fonts)" becomes "`VT323` (self-hosted woff2)"; Nunito and OpenDyslexic are self-hosted too.
  3. `web/src/styles/tokens.css`: reword the comment above `--font-dyslexia` (the stack keeps its fallbacks; VT323, Nunito and OpenDyslexic are self-hosted in `fonts.css`).
  4. `README.md`: credits name all three fonts and the OFL, and say the OpenDyslexic files are unmodified; the repo layout line no longer says Cloudflare Pages.
  5. `docs/BRIEF.md`: the Architecture line says Caddy on the VPS instead of Cloudflare Pages.
  → Refs: PWA-3.3, PWA-10.2.

---

## Phase 1: Fonts (self-hosted)

- [x] **3. Get the font files (done by the human)**
  The five font files, the three OFL texts and `SOURCES.md` are in `web/src/assets/fonts/`: `vt323-latin-400-normal.woff2`, `nunito-latin-600-normal.woff2`, `nunito-latin-700-normal.woff2`, `OpenDyslexic-Regular.woff2`, `OpenDyslexic-Bold.woff2`, `OFL-VT323.txt`, `OFL-Nunito.txt`, `OFL-OpenDyslexic.txt`. The packages are not dependencies; only the files are committed.
  → Refs: PWA-3.2, PWA-3.3.

- [x] **4. `fonts.css`, remove the third-party loads, font test**
  Create `web/src/styles/fonts.css` as in `design.md` section 7 (VT323 400; Nunito 600 and 700 with the Latin `unicode-range`; OpenDyslexic 400 and 700 with `font-display: swap` and NO `unicode-range`; all `font-display: swap`). Remove the `@import` line from `base.css`. Remove the two `preconnect` links and their comment from `web/index.html`. Import `./styles/fonts.css` first in `main.ts`. Do not change `--font-lcd`, `--font-ui` or `--font-dyslexia`.
  Tests `web/src/styles/fonts.test.ts` (asset test: the header comment says it reads the disk, PWA-9.5): P14, including that the five font files and the three OFL files exist and the five are referenced.
  → Refs: PWA-3.1 to PWA-3.6. Properties: P14.

---

## Phase 2: Pure logic (in `shared/`)

- [x] **5. Routing: `pwa-route.ts`**
  Create `shared/logic/pwa-route.ts` with the constants, `isApiPath`, `routeRequest` and `fetchUrlFor` as in `design.md` 4.1. Pure; no `Math.random`, no DOM beyond the standard `URL`.
  Tests `pwa-route.test.ts`: unit tests (`/api/say`, `/API/say`, `/api`, `/api/`, `/%61pi/say`, `/api%2Fsay`, `//api/say`, `/api\say`, `/x/../api/say`, `/%2561pi/say`, `/api%zz`, `/apiary`, `/apix.png`, `/assets/a.js`, `/` and `/index.html`; each with `GET` and `POST`; another origin with the same paths; a navigation; a `Range` request; a malformed URL). Properties P1, P2, P3.
  → Refs: PWA-4.1 to PWA-4.3. Properties: P1, P2, P3.

- [x] **6. Cleanup names and the response check**
  In `pwa-route.ts` add `isAcceptableResponse`, `staleCacheNames` and `incompleteCacheNames` as in `design.md` 4.1.
  Tests: unit tests (a 200 `audio/mpeg`; a 200 `text/html` for `/audio/a.mp3`; a 200 `text/html` for `/index.html`; a redirected 200; 404; opaque; `content-length: 0`; names `spellbound-precache-abc`, `x-spellbound-precache-1`, `Spellbound-Precache-1`, `workbox-precache`, the current name, duplicates). Properties P7, P8.
  → Refs: PWA-5.3, PWA-5.4, PWA-5.6. Properties: P7, P8.

- [x] **7. The plan: `pwa-precache.ts`**
  Create `shared/logic/pwa-precache.ts` with `SW_FORMAT`, `PRECACHE_BUDGET_BYTES`, `toUrlPath`, `isExcludedFile` and `planPrecache` as in `design.md` 4.2. The hash function is a parameter; the module imports nothing from Node.
  Tests `pwa-precache.test.ts`: unit tests (each excluded rule: `sw.js`, `sw.js.map`, `README.md`, `_headers`, `_redirects`, `.DS_Store`, `audio/NOTICE.txt`, `audio/voice-manifest.json`, `api/x.json`, `API/x.json`; a name with a space; `index.html` becomes `/index.html`; a duplicate path with two hashes; a hash function that returns a short string). Properties P4, P6 (use `node:crypto` in the test for the hash).
  → Refs: PWA-2.7, PWA-4.6, PWA-5.1, PWA-5.2. Properties: P4, P6.

- [x] **8. The build check: `pwa-build-check.ts`**
  Create `shared/logic/pwa-build-check.ts` with `checkBuild` as in `design.md` 4.3.
  Tests `pwa-build-check.test.ts`: unit tests, one per problem (no shell, a missing clip, a font file not in the plan, no manifest, an `/api/` url, `fonts.googleapis.com` in a CSS text, only four fonts, a total of 4 MiB + 1) and one that passes; the messages never contain file text.
  → Refs: PWA-9.2, PWA-2.9.

- [x] **9. Checkpoint: shared logic**
  Human runs `npm run typecheck` and `npx vitest --run`, sends any failures. Do not start phase 3 until this is green.

---

## Phase 3: The worker and the build step

- [x] **10. The worker core: `sw-core.ts`**
  Create `web/src/sw/sw-core.ts` with the types and `createSwCore` as in `design.md` section 5 (install with the pool of 4, the 30 s limit, the response checks, the marker last, resume; activate; decide; serve). It must not use `self`, `caches`, `fetch` or any global: everything comes from `deps`. Use the local types; do not add a `WebWorker` lib reference.
  Tests `sw-core.test.ts` with an in-memory fake `CacheStorageLike` that records every call, a scripted fake `fetch`, and a fake clock: install happy path (marker last; the shell is fetched as `/`; every other key as itself; `cache: 'no-cache'`; at most 4 at once); install on a complete cache does nothing; resume fetches only the missing keys; install start removes only incomplete caches that are not this build's; activate deletes exactly the stale names; `serve` hit and miss; `decide` for the cases of P1 to P3 through the core. Properties P9, P10.
  → Refs: PWA-2.4, PWA-2.5, PWA-4.4, PWA-4.5, PWA-5.3 to PWA-5.6. Properties: P9, P10.

- [x] **11. The glue: `sw.ts`, `globals.d.ts`, and the source checks**
  Create `web/src/sw/sw.ts` (three listeners, as in `design.md` 5.5; declares the minimal event types it uses) and `web/src/sw/globals.d.ts` (`declare const __SB_PLAN__: { readonly urls: readonly string[]; readonly cacheName: string }`). `sw.ts` imports only `sw-core.ts`.
  Tests: add the source checks of P12 to `sw-core.test.ts` (read `sw.ts`, `sw-core.ts` and the other `web/src` sources; the header comment says this test reads the disk, PWA-9.5).
  → Refs: PWA-4.7, PWA-5.5. Properties: P12.

- [x] **12. The build step and the real clip list**
  Create `scripts/pwa/build-sw.ts` as in `design.md` section 6 (walk `dist/`, SHA-256 with `node:crypto`, `planPrecache`, `checkBuild`, bundle `sw.ts` with Vite's `build()` in library mode with `define`, print the summary; exit 1 on any problem; no `dist/sw.js` on failure). In the root `package.json` set `"build": "vite build web && tsx scripts/pwa/build-sw.ts"`. Do not add dependencies.
  Create `web/src/sw/precache-real.test.ts` (asset test, header comment says it reads the disk): P5.
  **Checkpoint (human):** run `npm run build`. Expect one line `precache: N files, B bytes, cache spellbound-precache-…` and a file `dist/sw.js`. Run it twice with no change: the cache name must be identical. Change one clip's bytes (or touch the content of one `public` file), build again: the name must differ; put it back. Open `dist/sw.js`: it must contain the cache name and no `/api/` entry. Send `B` and the output of `du -sk dist/assets`.
  → Refs: PWA-5.1, PWA-5.2, PWA-9.1, PWA-9.2, PWA-9.6. Properties: P5.

---

## Phase 4: Manifest and icons

- [x] **13. The icon art (SVG sources)**
  Create `scripts/pwa/icons/icon.svg` and `scripts/pwa/icons/icon-full-bleed.svg` as in `design.md` 8.3: our ghost in the toy's style, flat shapes, no text, no embedded image, no external reference, no emoji, nothing from the 1978 toy. In the full-bleed file every visible shape is inside the circle of radius 204.8 around the centre and the orange background fills the square. Keep the code short and commented.
  → Refs: PWA-1.6, PWA-1.7.

- [x] **14. The PNG script**
  Create `scripts/pwa/make-icons.ts` as in `design.md` 8.4. Add `"pwa:icons": "tsx scripts/pwa/make-icons.ts"` to the root `package.json` and `@resvg/resvg-js` to `devDependencies` with the exact version from task 1 (no `^` or `~`). If task 1 did not give a version, stop and ask the human instead of guessing one. Tell the human to run `npm install` (the agent does not).
  → Refs: PWA-1.8, PWA-9.7.

- [x] **15. Generate the icons (human)**
  Run `npm install`, then `npm run pwa:icons`. Expect the four PNG files in `web/public/icons/` plus `icon.svg`. Look at them: the ghost is friendly and clear at 192 px; open `icon-maskable-512.png` in a maskable preview (for example maskable.app) with the circle and the rounded-square masks: nothing is cut; `apple-touch-icon.png` has no transparent corner. Check there is no text, no emoji and nothing that looks like the 1978 toy. Run it again: `git status` must show no change in the PNGs. Commit the PNGs.
  → Refs: PWA-1.3, PWA-1.6 to PWA-1.8, PWA-8.3.

- [x] **16. Manifest, `index.html` tags, asset test**
  Create `web/public/manifest.webmanifest` as in `design.md` 8.1. Replace the commented manifest line in `web/index.html` with the tags of 8.2 (keep the `theme-color` meta).
  Tests `web/src/pwa/pwa-assets.test.ts` (asset test): P13 (read the PNG headers with a few lines of byte reading; no image library).
  → Refs: PWA-1.1 to PWA-1.5, PWA-1.9. Properties: P13.

---

## Phase 5: Registration and the offline-aware screens

- [x] **17. Registration**
  Create `web/src/lib/sw-register.ts` as in `design.md` section 9. In `main.ts`, add `registerServiceWorker(defaultSwRegisterDeps());` as the very last line.
  Tests `sw-register.test.ts`: unit tests (dev does nothing; insecure does nothing; no support does nothing; production registers once with the exact arguments after load and idle; `readyState` already `complete`; a synchronous throw; a rejection; `warn` gets only the fixed text). Property P15.
  → Refs: PWA-5.7, PWA-6.1 to PWA-6.4. Properties: P15.

- [x] **18. Online status**
  Create `web/src/lib/online-status.ts` as in `design.md` 10.1. In `main.ts` create one default instance (`nav: navigator`, `target: window`).
  Tests `online-status.test.ts` with fake `nav` and `target`: unit tests (initial value; events; the listeners are added with the first subscriber and removed with the last; `destroy`; no `nav`). Property P16.
  → Refs: PWA-7.1. Properties: P16.

- [x] **19. Offline voice of a custom word**
  Read `web/src/audio/word-voice.ts`, `engine.ts` and their tests first. Add the optional `isOffline` to `WordVoiceDeps` and the early skip, and `setOnlineProbe` to the engine, as in `design.md` 10.2. Wire `engine.setOnlineProbe(online.isOffline)` in `main.ts`. Existing tests must pass unchanged.
  Tests: extend `word-voice.test.ts` (P11, plus: offline and `isCurrent` false gives `'stale'`; offline without speech gives `'none'`; the timer is never created) and `engine.test.ts` (offline custom word: fetcher 0 calls, speech used; a decoded buffer replays; a built-in word still plays its clip; going back online fetches again).
  → Refs: PWA-7.5, PWA-7.8. Properties: P11.

- [x] **20. Offline Snap a list**
  Read `web/src/screens/SnapListScreen.ts` and its tests first. Add `MSG.offline` to `snap-messages.ts`, the optional `online` dependency to `SnapListDeps`, and the behaviour of `design.md` 10.3. In `main.ts` pass `online` to `mountSnapListScreen`. The `network`, `timeout` and Cancel behaviour must not change.
  Tests (extend the Snap screen tests with a fake `online`): offline at mount shows the message, no photo controls, the manual button and Back; going online restores the controls; a photo chosen offline makes 0 `uploadList` calls; going offline while busy aborts the upload and shows the offline message (not the Cancel message) with manual entry, and the busy timers are cleared; a screen torn down while busy leaves 0 subscribers; the text has no "error" or "failed"; the 45 s path with `online` not offline is unchanged.
  → Refs: PWA-7.2 to PWA-7.4, PWA-7.6, PWA-7.7. 

- [x] **21. Lifecycle check**
  Follow `web/src/screens/ToyScreen.lifecycle.test.ts`: mount and unmount the Snap a list screen 5 times with a fake `online`; the subscriber count must be 0 after each unmount. Check that the toy screen is not affected (no new listener on it).
  → Refs: PWA-7.1, PWA-7.7.

- [x] **22. Checkpoint: everything in the repository**
  Human runs `npm run typecheck`, `npx vitest --run` and `npm run build`, and sends any failures and the printed precache line. Optional: `npm run preview` and open the shown address; DevTools, Application, Service Workers must show `sw.js` activated and Cache Storage one `spellbound-precache-…` cache; `npm run dev` must show no service worker and no request for `/sw.js`.

---

## Phase 6: Deployment and manual tests (human)

- [ ] **23. Deploy and check**
  Follow `design.md` section 13: put the Caddy block in place (static `dist/`, `/api` proxied with `header_up X-Client-IP {client_ip}`, the cache headers), deploy, and check with `curl -I`: the headers of `/sw.js`, `/manifest.webmanifest`, `/` and a hashed asset; that `/index.html` redirects to `/`; that a missing file such as `/audio/words/nothing.mp3` is a real 404 and not the shell; that `/api/...` reaches the Node server and the server sees the real client address in `X-Client-IP`; that the served page contains no injected script (Cloudflare proxy settings if the domain is proxied). Then on a laptop (Chrome) and on a phone (Android Chrome and iOS Safari): open the site once online and play a round; close all tabs; open it again so the worker controls it; turn on airplane mode; launch it: the toy opens; play Spell, Say It and Mystery Word with two packs; open Grown-ups, Progress, a saved list; switch the dyslexia font on (the text must change to OpenDyslexic, also offline) and quiet mode; check that Snap a list shows the offline message with manual entry and does not spin; check that a custom word is spoken by the browser voice at once. In DevTools, Cache Storage must not show any `/api` entry, and the Network tab must not show `/api/say` or `/api/wordlist` as "from ServiceWorker".
  → Refs: PWA-2.1 to PWA-2.6, PWA-4.4, PWA-7.2, PWA-7.5, PWA-10.1.

- [x] **24. Update test (human)**
  With the site installed and open: deploy a second build (change one word clip or one text). Reload the open tab: it must still show the old version and the DevTools Service Workers panel must show the new worker as "waiting" (it must not have taken over, and the page must not have reloaded by itself). Play a round to the end: nothing interrupts it. Close every tab or window of the app, open it again: the new version appears, only the new `spellbound-precache-…` cache remains. Then test a failed install: deploy a build where one precache file is missing (or go offline in the middle of the first install): the old version must keep working, and no second complete cache must appear.
  → Refs: PWA-5.3 to PWA-5.6.

- [x] **25. Real offline test with `vite preview` (human, after the build)**
  1. `npm run build`, then `npm run preview` and open the printed address (`localhost`, which counts as a secure context).
  2. Load the page and wait until DevTools, Application, Service Workers shows `sw.js` as activated and Cache Storage has one `spellbound-precache-…` cache.
  3. Reload once, so the worker controls the page (Application shows the page under "Clients", or the Network tab shows "(ServiceWorker)" for the assets).
  4. Stop the preview server (Ctrl-C in its terminal).
  5. Reload again. The toy must open. Play a round of Spell with a built-in pack (the word is spoken), a round of Say It and a round of Mystery Word. Turn the dyslexia font on: the text must change to OpenDyslexic.
  6. Open Grown-ups, then Snap a list while the server is stopped (the browser still thinks it is online, so this shows the normal network message, not the offline one; to see the offline message, tick "Offline" in DevTools, Network).
  7. Start the server again, reload, and check that nothing was lost (custom packs, progress).
  → Refs: PWA-2.1, PWA-2.4, PWA-3.5, PWA-10.4.

**Task 24, Nov 9 (Claude Code, live site, desktop browser pane, a real deploy of `da95b51`):** the old version was running and in control, with one saved card. After the deploy, the new worker installed and waited (`62692ed2743f5767`), and the open page kept playing the old build. After closing and reopening, the new worker took over, only the new cache remained (141 entries, none under `/api`), and the card survived. Not covered here: pressing reload while the new worker waits (run earlier on `vite preview`, not repeated live), and an app installed on a real phone, which stays with task 23.
