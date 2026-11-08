# Requirements: voice

One friendly, clear voice for every word. Built-in packs are pre-voiced at build time, so the app never needs the network for them. A parent's custom words are voiced on demand by `GET /api/say?word=`, made by a local Kokoro worker and cached on disk. If anything fails, the child still hears the browser's speech voice, so nobody waits and nobody hears nothing.

This spec covers:
- the generator that makes the built-in word and letter clips (Part A, build time, run by a human),
- the asset test that proves every clip exists and is sane,
- the voice worker (Python, loopback only),
- the `/api/say` route: gate, cache, one-at-a-time synthesis, output check, logs (Part B),
- the client: custom words use `/api/say` with a time limit and a speech fallback (Part C),
- notices, attribution and deployment notes (Part D).

It does not cover: other voices or languages, per-word pronunciation overrides, voicing sentences, streaming audio, any use of a language model, pre-fetching custom words before the round, sharing clips between devices, and the hook that runs the generator (the human adds it; see VOICE-1.13).

Conventions: EARS keywords (WHEN, WHILE, IF, WHERE, THE system SHALL) in capitals. "Worker" means the Python process in `voice-worker/`. "Clip" means one MP3 file. "Canonical word" means the `word` field of a built-in `WordEntry` (alternatives are accepted spellings, not spoken). "Say word" means a string that passes VOICE-4.4. "Now" means the injected clock. IDs are `VOICE-n.m`.

Related: `docs/BRIEF.md`; `.kiro/steering/product.md` (kid-safety rules 1 to 4, v1 scope 2 and 3); `.kiro/steering/tech.md` (AI endpoint guard, test rules, import rule); `.kiro/steering/design.md` (sound rules); `.kiro/specs/snap-a-list` (SNAP-2.2, SNAP-4.5, SNAP-6.10, gate and limiter design); `.kiro/specs/practice-engine` (spec style).

---

## VOICE-1 Pre-voiced clips (build time)

**VOICE-1.1** THE repository SHALL provide `npm run voice:generate`, run by a human. It SHALL start a small Node step (run with `tsx`) that lists the canonical word of every word in `BUILT_IN_PACKS` (deduplicated, sorted) and the letters a to z, decides which clips to make (VOICE-1.8), and passes only those clips to `scripts/voice/generate.py`.

**VOICE-1.2** THE generator SHALL read the environment variables `VOICE_PYTHON` (path of a Python 3.12 interpreter that has `kokoro-onnx`) and `KOKORO_MODEL_DIR` (a directory with the model and voices files). IF either is missing, empty, or points to something that does not exist, THEN THE generator SHALL stop with a non-zero exit code and a message that names the variable and says what to set, before it changes any file.

**VOICE-1.3** THE generator SHALL NOT need an API key or any network access. THE Python step SHALL NOT download anything.

**VOICE-1.4** THE generator SHALL voice every clip with voice `af_heart`, speed `0.9`, language `en-us`. For a word, the spoken text SHALL be the word itself. For a letter, the spoken text SHALL be the uppercase letter followed by a full stop (for example `A.`), because that form phonemises as the letter name.

**VOICE-1.5** EACH clip SHALL be mono MP3 with 120 ms of silence at the start and 120 ms at the end, with loudness normalised to one common level. Each clip SHALL be at most 100 KB, and all clips together SHALL be under 3 MB.

**VOICE-1.6** THE generator SHALL write word clips to `web/public/audio/words/<word>.mp3` and letter clips to `web/public/audio/letters/<letter>.mp3` (lowercase letter). The clips and the manifest SHALL be committed to git. The model and voices files SHALL NOT be committed.

**VOICE-1.7** THE generator SHALL write `web/public/audio/voice-manifest.json` with: `version`, `voice`, `speed`, `model` (an identifier of the model file: its name and the first 16 characters of its SHA-256), `words` (sorted canonical words) and `letters` (`a` to `z`). THE manifest SHALL be written last, and only when every clip of the run was made.

**VOICE-1.8** THE generator SHALL be idempotent. A pure function SHALL take the wanted clips, the clip files that exist, the previous manifest (or none), the current settings and a `force` flag, and SHALL return exactly which clips to make and which files to delete:
- a wanted clip is made when its file is missing, is not named in the previous manifest, or is empty;
- every clip is made when `force` is set, when there is no previous manifest, or when `voice`, `speed` or `model` differs from the previous manifest;
- a file in `words/` or `letters/` that is not a wanted clip (an orphan) is deleted; a wanted clip is never deleted, it is replaced when it is remade;
- when nothing differs, both lists are empty.

**VOICE-1.9** WHEN `--force` is given, THE generator SHALL make every clip again.

**VOICE-1.10** THE Python step SHALL write each clip to a temporary file in the same directory and rename it, so a stopped run never leaves a half-written `.mp3`. IF one clip fails, THE generator SHALL stop with a non-zero exit code, name the clip (it is a canonical word or a letter, never private data), and NOT write the manifest.

**VOICE-1.11** BUILT-IN words SHALL need no network call except the static clip files. `packWordAudioUrl(word)` SHALL stay `/audio/words/<word>.mp3`, and every built-in `audioUrl` SHALL point to a clip that exists (VOICE-2).

**VOICE-1.12** THE file `.kiro/steering/design.md` SHALL say that sound files are MP3 only (every supported browser decodes MP3), replacing "MP3 + OGG". THE file `web/public/audio/words/README.md` SHALL describe the real generator, the real naming, the manifest and the real format (VOICE-1.5), and SHALL NOT mention `scripts/generate-word-audio.mjs`, `web/src/lib/packs.ts`, 128 kbps, `/api/say` as the source of built-in clips, or hyphenated and apostrophe file names.

**VOICE-1.13** THE spec SHALL record that an agent cannot edit `.kiro/hooks`: the human adds a hook that runs `npm run voice:generate` when `shared/packs/built-in.ts` is saved. No hook file is part of this spec.

## VOICE-2 Asset integrity test

**VOICE-2.1** A test SHALL fail if any canonical word of any built-in pack has no file `web/public/audio/words/<word>.mp3`.

**VOICE-2.2** A test SHALL fail if any letter a to z has no file `web/public/audio/letters/<letter>.mp3`.

**VOICE-2.3** A test SHALL fail if any clip is empty, is over 100 KB, or does not start with an MP3 frame or an ID3 tag (`isMp3Bytes`).

**VOICE-2.4** A test SHALL fail if any file in `words/` or `letters/` that ends in `.mp3` is not named in the manifest, or if the manifest names a clip that has no file. Other files (`README.md`) SHALL be ignored.

**VOICE-2.5** A test SHALL fail if all clips together are 3 MB or more, or if the manifest `voice` or `speed` differs from the generator constants.

**VOICE-2.6** THE test SHALL only read the committed files. It SHALL be the one place in `web/` where a test reads the disk (see design D14).

## VOICE-3 The voice worker

**VOICE-3.1** THE worker SHALL be `voice-worker/worker.py`, using only the Python standard library for HTTP, plus `kokoro-onnx`. `voice-worker/requirements.txt` SHALL pin every package to an exact version.

**VOICE-3.2** THE worker SHALL bind to `127.0.0.1` only. IF the configured host is anything else, THEN it SHALL refuse to start. THE port SHALL come from the environment (`VOICE_WORKER_PORT`, default `8790`).

**VOICE-3.3** THE worker SHALL load the model once, at start, from `KOKORO_MODEL_DIR`, and SHALL stop with a clear error if the files are missing.

**VOICE-3.4** THE worker SHALL run one synthesis at a time. WHILE a synthesis is running, a second synthesis request SHALL get `503` at once (it SHALL NOT wait), and the health path SHALL still answer.

**VOICE-3.5** `GET /synth?word=<w>` SHALL check that `<w>` matches `[a-z]{1,20}` over the whole string (a trailing newline is not allowed), exactly one `word` parameter, and no other parameter. A failing request SHALL get `400` and SHALL NOT reach the synthesiser. The worker SHALL check the `Host` header is `127.0.0.1:<port>` (or `localhost:<port>`) and answer `400` otherwise.

**VOICE-3.6** A valid request SHALL return `200`, `Content-Type: audio/mpeg`, and the MP3 bytes made with the same voice, speed, padding, loudness and format as the build-time clips (the shared Python module, VOICE-3.8).

**VOICE-3.7** `GET /health` SHALL return `200` with a fixed JSON body when the model is loaded. It SHALL NOT synthesise.

**VOICE-3.8** THE text rules, silence padding, loudness and MP3 encoding SHALL live in one Python module (`voice-worker/voice_core.py`) used by both `worker.py` and `scripts/voice/generate.py`.

**VOICE-3.9** `voice-worker/test_voice.py` SHALL run with `python -m unittest` and SHALL NOT need the model, the network, a socket or ffmpeg: a fake synthesiser and a fake encoder SHALL be injected.

## VOICE-4 `/api/say`: the gate

`GET /api/say?word=<w>` is covered by the CST ai-endpoint-guard rules in `.kiro/steering/tech.md` even though Kokoro has no per-call fee. Clients never call the worker.

**VOICE-4.1** THE gate SHALL check, in this order, cheapest first, and stop at the first failure:
1. kill switch and configuration (VOICE-4.2),
2. temporary block on the client IP,
3. device token (VOICE-4.3), then temporary block on the device,
4. the input (VOICE-4.4),
5. rate limits (VOICE-4.5),
6. the cache (VOICE-5), then the synthesis cap and the worker (VOICE-6, VOICE-7).

**VOICE-4.2** IF `AI_DISABLED` is `1` or `VOICE_DISABLED` is `1`, THEN THE route SHALL answer `503` at once, before any token or input check. IF the device-token secret is unusable, THEN it SHALL answer `503` too.

**VOICE-4.3** THE route SHALL require the same anonymous device token as `/api/wordlist` (Bearer, same verification). A missing or bad token SHALL get `401` and a strike on the IP key; it SHALL also count on the IP limiter.

**VOICE-4.4** THE route SHALL accept the request only if: the query has exactly one parameter, it is named `word`, it appears exactly once, its decoded value is 1 to 20 characters, it equals its own `clean()` form (so nothing is stripped, trimmed, lowercased or changed), it matches `^[a-z]{1,20}$`, and it is not blocklisted (`isBlocked`). Otherwise THE route SHALL answer `400` with the fixed body `{"error":"bad_request"}` and add a strike on the IP key and on the device key. THE route SHALL NOT repair, trim, or lowercase the input.

**VOICE-4.5** THE route SHALL apply per-device and per-IP limits, each per minute and per day, recorded under keys that are separate from the `/api/wordlist` keys. THE limits SHALL come from `LIMIT_SAY_DEVICE_PER_MIN`, `LIMIT_SAY_DEVICE_PER_DAY`, `LIMIT_SAY_IP_PER_MIN` and `LIMIT_SAY_IP_PER_DAY` (defaults in the design), with plain-digit parsing and a fallback like the existing limits. The IP SHALL come only from `X-Client-IP`. A blocked call SHALL still be recorded (like SNAP-9.5). A limited request SHALL get `429` and `Retry-After`. A cache hit SHALL count toward these limits.

**VOICE-4.6** THE gate SHALL use the same strike blocker as `/api/wordlist`, so a device or IP that is temporarily blocked by either route is blocked for both.

**VOICE-4.7** THE route SHALL NOT read a request body and SHALL NOT accept any method except `GET`.

## VOICE-5 `/api/say`: the cache

**VOICE-5.1** THE route SHALL keep clips on disk in `server/data/voice/` (already gitignored; the path comes from `VOICE_CACHE_DIR`). The file path SHALL be built only from a validated say word, as `<dir>/<word>.mp3`, by one function that throws on any other input.

**VOICE-5.2** WHEN a clip is stored, THE route SHALL write it to a temporary file in the same directory and rename it. A reader SHALL never see a partial file.

**VOICE-5.3** THE cache SHALL hold at most `VOICE_CACHE_MAX_FILES` clips (default 5000). WHEN the cache is full, THE route SHALL still serve the synthesised clip and SHALL store nothing.

**VOICE-5.4** A cache hit SHALL NOT call the worker and SHALL NOT count toward the synthesis cap (VOICE-6.4). THE route SHALL check a cached file with the output check (VOICE-7.3) before it sends it; a bad cached file SHALL be removed and treated as a miss.

**VOICE-5.5** AT start, THE cache SHALL remove leftover temporary files and count the clips on disk. A missing directory SHALL be created.

## VOICE-6 `/api/say`: one synthesis at a time

**VOICE-6.1** THE route SHALL make at most one worker call at a time.

**VOICE-6.2** WHILE a word is being synthesised or is waiting, a second request for the same word SHALL share that one call. It SHALL NOT start another.

**VOICE-6.3** THE route SHALL keep a waiting queue of at most 5 distinct words. A request for a new word that finds the queue full SHALL get `503`. A request that waits more than 10 s in the queue SHALL get `503`.

**VOICE-6.4** THE route SHALL keep a global cap on syntheses per UTC day, `VOICE_DAILY_SYNTH_CAP` (default 2000). WHEN a worker call is about to start, THE route SHALL count it; WHEN the count has reached the cap, it SHALL NOT call the worker and SHALL answer `503`. The count SHALL never go over the cap. Cache hits and shared calls SHALL NOT count.

**VOICE-6.5** THE worker call SHALL time out after 10 s. A timeout SHALL be treated as a worker failure (VOICE-7.2).

## VOICE-7 `/api/say`: worker call, output check, response

**VOICE-7.1** THE worker URL SHALL come from `VOICE_WORKER_URL` and SHALL be accepted only if it is `http:` on `127.0.0.1`, `localhost` or `[::1]`. IF it is missing or not accepted, THEN THE route SHALL answer `503` for a cache miss (cache hits still work).

**VOICE-7.2** IF the worker is unreachable, times out, answers a non-200 status, or throws, THEN THE route SHALL answer `503`. THE body of every `503` from this route SHALL be the fixed `{"error":"voice_unavailable"}` and SHALL NOT name the worker, Kokoro, a URL, a port or a path. The same holds for the `502` in VOICE-7.3 (`{"error":"unreadable"}`).

**VOICE-7.3** BEFORE a clip is sent or cached, THE route SHALL check that it starts with an MP3 frame or an ID3 tag and is at most 200 KB (and not empty). IF the check fails, THEN THE route SHALL answer `502` and SHALL NOT cache it.

**VOICE-7.4** A success SHALL be `200` with `Content-Type: audio/mpeg`, `Cache-Control: private, max-age=2592000` and `X-Content-Type-Options: nosniff`. Every error response SHALL keep `Cache-Control: no-store`.

**VOICE-7.5** THE guard layers 2 (scope-locked prompt) and 3 (model pre-check) SHALL NOT apply to this route, because no language model is involved and the input is letters only. THE route SHALL still satisfy rules 1 to 5 of the AI endpoint guard. This exception SHALL be written in `.kiro/steering/tech.md` next to the photo-only exception (VOICE-10.3).

## VOICE-8 Logs and privacy

**VOICE-8.1** THE route SHALL write one request log line for every call, with the same fields as `/api/wordlist` (route, status, verdict, hashed device and IP, latency) and one more field `cache` with the value `hit`, `miss` or `none`.

**VOICE-8.2** THE logs SHALL NOT contain the word (a parent's list may contain a name), the query string, the token, the worker URL, or any error message from the worker. Provider-style detail for a worker failure SHALL be limited to a fixed kind (`unreachable`, `timeout`, `status`, `bad_audio`).

**VOICE-8.3** THE route SHALL NOT keep the word anywhere except the cache file name, which is needed to serve it.

## VOICE-9 Client

**VOICE-9.1** WHEN a custom word (an entry with no `audioUrl`) is spoken and it is a say word (VOICE-4.4), THE audio engine SHALL ask `/api/say` through the API client, decode the audio and play it.

**VOICE-9.2** IF the request fails, is refused, returns audio that does not pass the MP3 check, cannot be decoded, or takes longer than 6 s from the start of the request (token request included), THEN THE engine SHALL use the browser speech voice at once. WHERE no browser voice exists, THE engine SHALL do what it does today (show the word, keep replay visible).

**VOICE-9.3** BUILT-IN words (an entry with an `audioUrl`) SHALL NEVER call `/api/say`, even when their clip fails to play; they use the browser voice then. A custom word that is not a say word (it has an apostrophe or hyphen) SHALL NOT call `/api/say`; it uses the browser voice.

**VOICE-9.4** LETTERS SHALL always use the static letter clips, and SHALL NEVER call `/api/say`.

**VOICE-9.5** FOR each speak request, exactly one voice SHALL be heard: the clip, or the browser speech voice, never both and never twice. WHEN the 6 s limit has passed, THE engine SHALL cancel the request, and a clip that arrives later SHALL NOT play.

**VOICE-9.6** A STALE result SHALL NOT play: IF the round moved on (a new speak request, a new word, a pack change, or the screen was left) before the audio is ready, THEN THE engine SHALL drop the result and SHALL NOT use the speech fallback for it either.

**VOICE-9.7** A REPLAY of a custom word that was already decoded SHALL reuse the decoded buffer and SHALL NOT call `/api/say` again.

**VOICE-9.8** QUIET mode SHALL behave as today: it silences sound effects only; the voice is not muted, and there is no auto-play of the word in quiet mode (the tap on replay is the trigger).

**VOICE-9.9** THE API client SHALL read a `/api/say` response only if it is `200`, has `Content-Type: audio/mpeg`, is at most 200 KB and passes the MP3 check. Server body text SHALL NOT be copied into a result. WHEN the server answers `401`, THE client SHALL drop the token, get a new one and try once more, like `uploadList`.

**VOICE-9.10** THE audio engine SHALL accept a fetched clip only if it passes the MP3 check, so a dev server that answers a missing file with `index.html` leads to the speech fallback and never to "Unable to decode audio data".

**VOICE-9.11** THE sentence below SHALL be added to the end of the Snap a list privacy notice (`SNAP-2.2`, `snap-messages.ts`), in the same simple English: "The words are also sent to our server to make the voice. Please do not put names in lists."

## VOICE-10 Attribution and notes

**VOICE-10.1** THE README SHALL have a credit line, and `web/public/audio/NOTICE.txt` SHALL contain the line: `Voice generated with Kokoro-82M (Apache-2.0), https://hf.co/hexgrad/Kokoro-82M`.

**VOICE-10.2** THE spec SHALL record the deployment notes (design section 14): the worker runs under a memory limit of 1 GB, listens on `127.0.0.1` only, and is restarted on failure.

**VOICE-10.3** THE file `.kiro/steering/tech.md` SHALL say, next to the photo-only exception under rule 7: "`/api/say` (letters only, no language model) skips rules 6 and 7 and keeps rules 1 to 5; its output is audio checked by signature and size. See `.kiro/specs/voice/design.md` section 5." The folder layout SHALL gain `voice-worker/` and `scripts/voice/`.

**VOICE-10.4** THE amendments to the snap-a-list spec SHALL be: SNAP-6.10 (custom words use `/api/say` first, with the browser voice as fallback), SNAP-4.5 (the API client is used by Snap a list for `/api/wordlist` and by the audio engine for `/api/say`; `/api/wordlist` is still called only with an image), SNAP-2.2 (the added sentence of VOICE-9.11), and the notes that say `/api/say` is another spec.

## VOICE-11 Tests and red-team

**VOICE-11.1** THE offline red-team test SHALL include `/api/say` with a fake worker and a fake cache filesystem. FOR each case in the design (section 12), THE test SHALL show the fake worker was called 0 times, no file was written, the status and body are the expected fixed ones, and no log line contains the input.

**VOICE-11.2** Tests SHALL NOT call the network, the real worker, Kokoro, or ffmpeg. The only test that reads files is the asset test (VOICE-2.6).

**VOICE-11.3** EACH route handler SHALL have at least one happy-path and one error-path test (tech.md).

## Out of scope

- Voicing apostrophe and hyphen words on the server (they use the browser voice).
- Pre-fetching the voices of a whole custom list.
- Any language model, any paid service, any third-party endpoint.
- Sharing, syncing or listing cached clips.
- Per-user voice settings.
