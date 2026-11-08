# Tasks: voice

Complete in order; later tasks depend on earlier ones. Each task names its tests. Property IDs (`P1`…`P11`) are in `design.md` section 13. Requirement refs are `VOICE-n.m`.

The agent cannot run commands. At each **Checkpoint**, the human runs `npm run typecheck` and `npx vitest --run` (and, from task 4, the Python unit tests) and sends back any failures. Some checkpoints need the human to run the generator on the Mac that has the model.

Rules for every task: TypeScript strict, no `any`, named exports only, `kebab-case.ts` files (components `PascalCase.ts`), no test may call the network, the real worker, Kokoro or ffmpeg (the asset test of task 10 is the one test that reads committed files), never log the word, the query, a token or the worker URL. Never use the brand name of the 1978 talking spelling toy. Do not add runtime dependencies (the Python packages are the agreed stack for the worker; their versions are pinned). Agents cannot edit `.kiro/hooks`; the hook in task 26 is for the human.

---

## Phase 0 — Documents, steering and checks

- [x] **1. Check the environment (human answers, nothing is installed)**
  Read `package.json`, `tsconfig.json` and `server/package.json`. Tell the human: (a) whether `tsx` resolves from the repository root for `npm run voice:generate` (the root has no `tsx`; the server workspace uses `--import tsx`); (b) whether `tsconfig.json` includes `scripts/`; (c) the exact model and voices file names the human has in `KOKORO_MODEL_DIR` (ask; the defaults `kokoro-v1.0.onnx` and `voices-v1.0.bin` are not verified). Do not install anything and do not edit `package.json` in this task.
  → Refs: VOICE-1.1, VOICE-1.2.

- [x] **2. Steering and spec amendments**
  Edit, in this order, with the exact wording of the requirements:
  1. `.kiro/steering/design.md`: "All audio files: MP3 + OGG for compatibility" becomes "All audio files: MP3 only (every supported browser decodes MP3)". (VOICE-1.12)
  2. `.kiro/steering/tech.md`: under rule 7, add the `/api/say` exception sentence of VOICE-10.3 right after the photo-only exception; add `voice-worker/` and `scripts/voice/` to the folder layout. (VOICE-7.5, VOICE-10.3)
  3. `.kiro/specs/snap-a-list/requirements.md`: amend SNAP-6.10 (a custom word first asks `/api/say`, and uses the browser voice if that fails or takes over 6 s; no browser voice → as before), SNAP-4.5 (the API client calls `/api/wordlist` only from the Snap a list flow and only with an image; the audio engine uses it to call `/api/say` only for a custom word that is a say word), SNAP-2.2 (add the sentence of VOICE-9.11), and the out-of-scope line about `/api/say`. In `design.md` update D7, the "Audio fallback" note and the open question 6; in `tasks.md` add one line under tasks 29 and 33 that they were amended by `.kiro/specs/voice`. (VOICE-10.4)
  → Refs: VOICE-1.12, VOICE-7.5, VOICE-10.3, VOICE-10.4.

- [x] **3. README, NOTICE and the audio README**
  Add the credit line of VOICE-10.1 to `README.md` (a short "Credits" section) and create `web/public/audio/NOTICE.txt` with the exact line `Voice generated with Kokoro-82M (Apache-2.0), https://hf.co/hexgrad/Kokoro-82M`. Rewrite `web/public/audio/words/README.md` for the real generator (`npm run voice:generate`, the two environment variables, `--force`, the manifest, MP3 mono 48 kbps with 120 ms silence, lowercase letters-only names, letters in `../letters/`, the clips are committed and the weights are not). Remove every statement of VOICE-1.12.
  → Refs: VOICE-1.12, VOICE-10.1.

---

## Phase 1 — Pure shared logic

- [x] **4. `mp3.ts` and `voice-word.ts`**
  Create `shared/logic/mp3.ts` (`MAX_SAY_BYTES`, `isMp3Bytes`, `checkSayAudio`) and `shared/logic/voice-word.ts` (`SAY_WORD_RE`, `parseSayWord`) as in `design.md` 5.3 and 8.1. `voice-word.ts` imports `clean` from `word-clean.ts` and `isBlocked` from `../safety/blocklist.ts`. Pure; no I/O.
  Tests `mp3.test.ts` and `voice-word.test.ts`: unit tests (ID3, frame sync `FF FB`, `FF F3`, `RIFF`, `<html>`, empty, 200 KB and 200 KB + 1; `cat`, `a`, 20 and 21 letters, `Cat`, `ca t`, `cat\n`, `it's`, `shit`, non-strings). Properties P1 (validator part) and P7 (`checkSayAudio`).
  → Refs: VOICE-4.4, VOICE-7.3, VOICE-9.9. Properties: P1, P7.

- [x] **5. `voice-plan.ts`**
  Create `shared/logic/voice-plan.ts` with the constants and types of `design.md` 3.2 and `planVoiceClips` (3.3). Pure; sorted outputs; duplicates ignored.
  Tests `voice-plan.test.ts`: unit tests (first run: all made, none removed; nothing changed: both empty; one missing; one empty file; one orphan; a wanted file not in the manifest; `force`; each of `voice`, `speed`, `model` changed; a word removed from the packs). Property P6 with a reference written from VOICE-1.8, not copied from the code.
  → Refs: VOICE-1.8, VOICE-1.9. Properties: P6.

- [x] **6. Checkpoint: shared logic**
  Human runs `npm run typecheck` and `npx vitest --run`, sends any failures. Do not start phase 2 until this is green.

---

## Phase 2 — The Python side

- [x] **7. `voice_core.py` and its tests**
  Create `voice-worker/voice_core.py` (`text_for`, `pad`, `encode_mp3`, `make_clip`, `WORD_RE`, constants) as in `design.md` 3.5. `synth` and `run` (the subprocess runner) are injected. Use `re.fullmatch`, never `$`. Create `voice-worker/test_voice.py` with `unittest`: table tests for `text_for` (all 26 letters give `A.` … `Z.`), `pad` (length and zeros at both ends for several sample rates), `make_clip` with a fake synthesiser and a fake encoder (the encoder gets the padded samples), `encode_mp3` builds the expected ffmpeg command line with a fake runner (no ffmpeg run), the seeded random loop of P11.
  → Refs: VOICE-1.4, VOICE-1.5, VOICE-3.8, VOICE-3.9. Properties: P11.

- [x] **8. `generate.py`, `generate.ts` and `npm run voice:generate`**
  Create `scripts/voice/generate.py` (reads the job JSON, loads the model once, makes each clip with `voice_core.make_clip`, writes `.tmp` then `os.replace`, prints `failed: <kind> <name>` and exits 1 on a failure) and `scripts/voice/generate.ts` (steps 1 to 9 of `design.md` 3.4, with the exact error messages for a missing `VOICE_PYTHON` or `KOKORO_MODEL_DIR`). Add `"voice:generate": "tsx scripts/voice/generate.ts"` to the root `package.json` scripts (use the answer of task 1; if `tsx` does not resolve from the root, stop and ask the human instead of adding a dependency). Keep file listing, hashing and spawning behind small functions so `generate.ts` can be type-checked; add scripts to the root `tsconfig.json` `include` if task 1 said they are missing.
  Tests: none new for `generate.py` (it only calls `make_clip`, tested in task 7) and none for `generate.ts` beyond `planVoiceClips` (P6, task 5); say so in the **Done** line. The checkpoint in task 9 is the real test.
  **Done.** No new tests for `generate.py` (it only calls `make_clip`, tested in task 7) or `generate.ts` (only `planVoiceClips` is logic, tested by P6 in task 5). `tsx` resolves from the root (v4.23.15, confirmed by the human); `scripts/**/*.ts` added to the root `tsconfig.json` `include`.
  → Refs: VOICE-1.1 to VOICE-1.3, VOICE-1.6, VOICE-1.7, VOICE-1.10.

- [x] **9. Checkpoint: generate the clips (human, on the Mac with the model)**
  Human: set `VOICE_PYTHON` and `KOKORO_MODEL_DIR`, run `python -m unittest voice-worker/test_voice.py` (or `discover`), then `npm run voice:generate`. Expect `make 146` or similar (all letters and all canonical words), clips in `web/public/audio/words/` and `letters/`, and `voice-manifest.json`. Run it again: it must print `up to date` and change nothing. Run `npm run voice:generate -- --force` once to see it remake all. Listen to five words and all 26 letters: clear, kind voice; letters sound like letter names (`W` is "double-u"); similar loudness; no clicks at the ends. Send any problem back; loudness (design 3.5) may be tuned, then `--force`. Then commit the clips and the manifest (not the weights). Check the size: each clip ≤ 100 KB, all clips under 3 MB.
  → Refs: VOICE-1.4 to VOICE-1.9.

- [x] **10. Asset integrity test**
  Create `web/src/audio/voice-assets.test.ts`: read `web/public/audio/` (this is the one test that reads the disk; the header comment says so and cites VOICE-2.6). It checks VOICE-2.1 to VOICE-2.5 using `BUILT_IN_PACKS`, `isMp3Bytes`, the manifest and the constants. Use `import.meta.url` to find the folder; no network.
  → Refs: VOICE-1.11, VOICE-2.1 to VOICE-2.6.

- [x] **11. `worker.py` and its tests**
  Create `voice-worker/worker.py` as in `design.md` section 4: loopback bind check, model loaded once, `handle(...)` function, non-blocking lock, `/synth`, `/health`, fixed error bodies, no word in any log line. Create `voice-worker/requirements.txt` with exact pins. Add to `test_voice.py`: `handle` happy path with the fake synthesiser and encoder (200, `audio/mpeg`); `400` for no word, two words, an extra parameter, `Cat`, `cat\n`, 21 letters, empty, a wrong `Host`; `503` when the lock is held (and `/health` still `200`); a synthesiser that raises gives `500` with the fixed body and no exception text; refuses a non-loopback host at startup (test the function that checks it).
  Ask the human for the `pip freeze` of the virtualenv before writing `requirements.txt`; if it was not provided, pin `kokoro-onnx==0.6.1` and mark the other lines `# TODO pin` and tell the human.
  → Refs: VOICE-3.1 to VOICE-3.9, VOICE-10.2.

- [x] **12. Checkpoint: Python and shared**
  Human runs the Python unit tests with `VOICE_PYTHON`, plus `npm run typecheck` and `npx vitest --run`, and sends any failures. Optional manual check: start the worker (`VOICE_PYTHON voice-worker/worker.py`), `curl 'http://127.0.0.1:8790/health'` and `curl -o /tmp/test.mp3 'http://127.0.0.1:8790/synth?word=ghost'`, play the file, then stop the worker.

---

## Phase 3 — The server

- [x] **13. Config, rate rules and error code**
  In `server/src/config.ts` add the fields of `design.md` 5.4 (`voiceDisabled`, `voiceWorkerUrl` accepted only for `http:` on `127.0.0.1`, `localhost` or `[::1]`, `voiceDailySynthCap`, `voiceCacheMaxFiles`, `voiceCacheDir`, and the four `limits.say*`) with the existing parse helpers. In `rate-limiter.ts` add `sayDeviceRules` and `sayIpRules`. In `gate.ts` add `'voice_unavailable'` to `ErrorCode`; in `reply.ts` allow it with `503` (keep `errorResponse` the only builder of error bodies).
  Tests: extend `config.test.ts` (defaults; `VOICE_DISABLED=1`; bad numbers fall back; worker URL `http://127.0.0.1:8790` accepted, `http://evil.example`, `https://127.0.0.1`, `http://127.0.0.1.evil.example`, `file:///x`, empty rejected); a small test for the rules.
  → Refs: VOICE-4.2, VOICE-4.5, VOICE-6.4, VOICE-7.1, VOICE-5.3.

- [x] **14. The cache**
  Create `server/src/voice/cache.ts` (`VoiceFs`, `cachePath`, `createVoiceCache`) as in `design.md` section 6, with a real `VoiceFs` over `node:fs/promises` in `server/src/voice/fs.ts` (not unit tested; type-checked) and an in-memory fake in `test-support.ts` that records every call. `get` uses `checkSayAudio`.
  Tests `cache.test.ts`: unit tests (miss, put then get, a bad cached file is removed and missed, temp files removed at init, directory created, a failing rename leaves no `.mp3`, a random-based temp name). Properties P1 (cache path part) and P8.
  → Refs: VOICE-5.1 to VOICE-5.5. Properties: P1, P8.

- [x] **15. The scheduler and the synthesis cap**
  Create `server/src/voice/scheduler.ts` as in `design.md` section 7 and `server/src/voice/synth-cap.ts` (`createSynthCap(limit, now)` with `reserve(): boolean`, a UTC-day reset using `utcDay` from `guards/budget.ts`). Use a fake clock and deferred promises in the tests.
  Tests `scheduler.test.ts` and `synth-cap.test.ts`: unit tests (one word runs; same word twice shares one call; 6 distinct words fill the queue and the 7th is `queue_full`; a queued word times out after 10 s; a worker call times out after 10 s and the next word starts; `synth_cap` for the running and the waiting words; a throw becomes `failed`; the state is clean after each). Properties P3 and P4.
  → Refs: VOICE-6.1 to VOICE-6.5. Properties: P3, P4.

- [x] **16. The worker client**
  Create `server/src/voice/worker-client.ts` (`createWorkerRun`) as in `design.md` 7.1, with injected `fetch`. Returns `null` when the URL is empty or not loopback `http:`.
  Tests `worker-client.test.ts` with a fake `fetch`: URL and `redirect: 'error'`; 200 with bytes; non-200 → `status`; throw → `unreachable`; abort → `timeout`; a body over 200 KB + 1 → `bad_audio`; an error message that contains the URL is never in the result.
  → Refs: VOICE-6.5, VOICE-7.1, VOICE-7.2, VOICE-8.2.

- [x] **17. The gate**
  Create `server/src/guards/gate-say.ts` with `runSayGate` (S0 to S5, `design.md` 5.2). Reuse `clientIp`, `verifyToken`, `ipKey`, `deviceKey`, the strike blocker and the limiter with `say:` keys. The input comes from a `URLSearchParams` built from the request URL; it checks exactly one key `word`, one value, `parseSayWord`. It never calls the worker, never logs.
  Tests `gate-say.test.ts`: each step on its own and the order (kill switch before token; token before input; input before the limit; a cache hit still counts); the limit boundary; a blocked IP or device; the `/api/wordlist` counters never change. Property P10.
  → Refs: VOICE-4.1 to VOICE-4.7. Properties: P10.

- [x] **18. The route**
  Create `server/src/routes/say.ts` (`registerSayRoute`, flow in `design.md` section 8), extend `AppDeps` with `voice`, register the route in `createApp`, and build the real dependencies in `index.ts` (cache `init()` before listening; a failing `init` logs a fixed line and the route works without storing). Extend `logRequest` and the logger with the `cache` field (`design.md` 11); extend `log.test.ts`. Extend `test-support.ts` with a fake worker (call count, a held promise, a scripted reply or error), the fake `VoiceFs`, and a `saysRequest(word, options)` helper; keep the existing wordlist harness as it is.
  Tests `say.test.ts`: happy path (miss then hit; hit does not call the worker; the headers of VOICE-7.4; body bytes equal the worker's); error paths for every row of `design.md` section 10 that is a server row; `put` `full` still serves; a failing write still serves; joined requests both get the bytes and only one write; method not `GET`. Properties P2, P7 (route part) and P9.
  → Refs: VOICE-4, VOICE-5, VOICE-6, VOICE-7, VOICE-8, VOICE-11.3. Properties: P2, P7, P9.

- [x] **19. Red-team**
  Extend `server/src/redteam.offline.test.ts` with the section for `/api/say`: cases V1 to V23 of `design.md` section 12 and the common checks. Add a header comment like the existing one: which template tests do not apply (layers 2 and 3, VOICE-7.5) and why.
  → Refs: VOICE-11.1, VOICE-11.2.

- [x] **20. Checkpoint: server**
  Human runs `npm run typecheck` and `npx vitest --run`, sends any failures. Optional manual check: start the worker and the server (`npm run dev:server` with `VOICE_WORKER_URL=http://127.0.0.1:8790`), get a token with `POST /api/device`, then `curl -H "Authorization: Bearer <token>" -o /tmp/x.mp3 'http://127.0.0.1:3001/api/say?word=ghost'` twice; the second must be fast and the worker must log one call; the file appears in `server/data/voice/`.

---

## Phase 4 — The client

- [x] **21. `fetchSay` in the API client**
  Add `fetchSay(word, signal)` to `web/src/lib/api-client.ts` as in `design.md` 9.1: `parseSayWord` first (no request for a non-say word), one retry after a 401 with a fresh token, status/Content-Type/size/`checkSayAudio` checks, results built from the status only. Update the header comment of the file (it now serves `/api/wordlist` and `/api/say`; `/api/wordlist` still only with an image) and the `ApiClient` type.
  Tests: extend `api-client.test.ts` with a mocked `fetch`: happy path (Bearer header, URL-encoded word, no body, `credentials: 'omit'`); 401 then success retries once; 401 twice stops; 429 reads `Retry-After`; 503 → `unavailable`; network failure; an HTML body with status 200 → `unreadable`; wrong `Content-Type`; a body over 200 KB; a non-say word makes no request; a hostile body never appears in a result.
  → Refs: VOICE-9.1, VOICE-9.9, VOICE-10.4.

- [x] **22. `word-voice.ts`**
  Create `web/src/audio/word-voice.ts` (`voiceCustomWord`, algorithm in `design.md` 9.2). Pure orchestration over injected dependencies and a fake-able `Clock`.
  Tests `word-voice.test.ts`: unit tests (clip wins; fetch returns null → speech; limit passes → speech and the late clip is dropped; decode fails → speech; no speech → `'none'`; `isCurrent` false at each of the three points → `'stale'`; the timer is cleared on every path). Property P5.
  → Refs: VOICE-9.1, VOICE-9.2, VOICE-9.5, VOICE-9.6. Properties: P5.

- [x] **23. Engine integration**
  In `web/src/audio/engine.ts`: `setSayFetcher`; `speakEntry(entry, opts)` with the latest-wins token; custom say words go through `voiceCustomWord` with `timeoutMs` 6000; the buffer key `say:<word>` and the 50-entry limit (D16); replay reuses the buffer; built-in entries and non-say words never call the fetcher; `defaultFetch`/`#fetchAndCacheUrl` require `checkSayAudio` before `decodeAudioData`. Update the header comment. Read the current `engine.test.ts` first; fix its fixtures so fake bytes start with an MP3 header; keep the existing tests passing.
  In `main.ts` wire `engine.setSayFetcher((w, s) => api.fetchSay(w, s))` and pass `isCurrent` in the `speakWord` effect (design 9.3). Do not change quiet-mode behaviour or the auto-play rule.
  Tests: extend `engine.test.ts`: custom word → fetcher called once, clip played, replay does not call the fetcher; built-in word with a failing clip → speech and the fetcher is never called; a word with `'` → speech and the fetcher is never called; letters → static only; a missing static file answered with HTML → no `decodeAudioData` call, speech; a newer `speakEntry` makes the older one silent; quiet mode does not mute the voice; no fetcher set → the browser voice as today.
  → Refs: VOICE-9.1 to VOICE-9.10.

- [x] **24. Privacy sentence**
  Append the sentence of VOICE-9.11 to `MSG.privacy` in `web/src/lib/snap-messages.ts`. Update the existing test that checks the notice, if any, and add a check that the notice contains the new sentence and still contains the photo sentences of SNAP-2.2.
  → Refs: VOICE-9.11.

- [x] **25. Checkpoint: client**
  Human runs `npm run typecheck` and `npx vitest --run`, sends any failures. Manual check in the browser (`npm run dev` and the dev server running with the worker): a built-in pack word is heard from the static clip with no `/api/say` request in the network tab; a custom word is heard in the same voice; a second replay makes no request; stop the worker and a custom word is heard in the browser voice within about 6 s; a missing static file (rename one clip temporarily and put it back) gives the browser voice and no "Unable to decode audio data" message in the console; quiet mode: the round does not auto-play a word, a tap on replay does.

---

## Phase 5 — Wrap-up (human)

- [ ] **26. Hook and deployment (human)**
  **Hook part done:** the human added `.kiro/hooks/regen-voice-on-pack-change.json` (runs `npm run voice:generate` when `shared/packs/built-in.ts` is saved; it needs `VOICE_PYTHON` and `KOKORO_MODEL_DIR` in the shell it runs in). **Still open:** confirm the `LIMIT_SAY_*` numbers and the deployment (see below).
  Add `.kiro/hooks/` entry that runs `npm run voice:generate` when `shared/packs/built-in.ts` is saved (agents cannot edit `.kiro/hooks`, so the human does it; the hook needs `VOICE_PYTHON` and `KOKORO_MODEL_DIR` in the shell it runs in). Confirm the `LIMIT_SAY_*` numbers. Later, deploy with the notes in `design.md` section 14 (memory limit 1 GB, loopback only, restart on failure, `ffmpeg` installed, `VOICE_WORKER_URL` set).
  → Refs: VOICE-1.13, VOICE-10.2.
