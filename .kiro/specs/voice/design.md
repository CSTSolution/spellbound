# Design: voice

Refs use `VOICE-n.m` from `requirements.md`. Property IDs (`P1`…`P11`) are the properties the fast-check tests must implement (section 13).

## 1. Overview

```
 BUILD TIME (human runs: npm run voice:generate)
 ───────────────────────────────────────────────
 shared/packs/built-in.ts ──► scripts/voice/generate.ts ──► planVoiceClips() (pure, shared/logic/voice-plan.ts)
                                      │  make[] only
                                      ▼
                          $VOICE_PYTHON scripts/voice/generate.py ──► voice-worker/voice_core.py ──► kokoro-onnx + ffmpeg
                                      │
                                      ▼
            web/public/audio/words/<w>.mp3, letters/<l>.mp3, voice-manifest.json   (committed)

 RUN TIME
 ────────
 built-in word / letter ──► static file /audio/... (Cloudflare Pages) ──► Web Audio decode ──► play
                                       └─ fails ──► browser speech voice

 custom word ──► engine.speakEntry ──► word-voice.ts (orchestrator, 6 s limit)
                      │ say word?            └─ fails / late ──► browser speech voice (once)
                      ▼
          api-client.fetchSay ── GET /api/say?word= ──► Caddy ──► Hono (server/src/routes/say.ts)
                                                                    │ gate (S0..S5)
                                                                    │ cache hit? ──► serve
                                                                    │ miss: synth cap ► scheduler (1 at a time, queue ≤ 5)
                                                                    ▼
                                                      worker-client ──HTTP 127.0.0.1──► voice-worker/worker.py
                                                                    │ output check (signature, ≤ 200 KB)
                                                                    ▼
                                                      cache write (tmp + rename) ► server/data/voice/<word>.mp3
```

Import rule (tech.md): `web/` and `server/` import `shared/`; neither imports the other. `scripts/voice/` may import `shared/`. The worker is Python and shares nothing with TypeScript except the numbers in the manifest.

## 2. Decisions

| # | Decision | Why |
|---|----------|-----|
| D1 | Pre-voiced clips are made at build time and committed. Built-in words never call the server. | Offline, instant, no cost, no abuse surface. Today the clips do not exist, so everything falls back to the browser voice. |
| D2 | Node plans, Python synthesises. `planVoiceClips` is pure TypeScript in `shared/logic/`; the Python step receives only the clips to make. | The plan (idempotence, orphans, settings change) is the part that needs property tests, and tech.md puts pure logic in `shared/`. Python stays small and simple. |
| D3 | One Python module, `voice-worker/voice_core.py`, does text rules, padding, loudness and MP3 encoding for both the generator and the worker. `generate.py` adds `voice-worker/` to `sys.path`. | A custom word must sound like a built-in word. One code path guarantees it (VOICE-3.8). |
| D4 | MP3 encoding uses `ffmpeg` (a subprocess, `libmp3lame`, mono, 24 kHz, 48 kbps CBR, `loudnorm`). | ffmpeg is on the Mac and on the VPS (deployment note). No extra Python package, and loudness handling is built in. A 1 s clip is about 6 KB, so 3 MB for ~150 clips is far from the limit. |
| D5 | The settings are constants in `shared/logic/voice-plan.ts`: `VOICE_ID = 'af_heart'`, `VOICE_SPEED = 0.9`, `VOICE_LANG = 'en-us'`, `PAD_MS = 120`. The generator passes them to Python; the worker has the same constants in `voice_core.py`. A test (VOICE-2.5) compares the manifest with the TypeScript constants. | One place to change; a mismatch is caught. |
| D6 | The manifest records `model` as the model file name plus the first 16 hex characters of its SHA-256. | A new model changes the sound, so every clip must be remade. Name alone is not enough; hashing 325 MB takes about a second, once per run. |
| D7 | `/api/say` takes letters only: `^[a-z]{1,20}$` and equal to its `clean()` form. Words with `'` or `-` use the browser voice. | The cache path is then a plain file name with no escaping question, the attack surface is tiny, and text such as `it's` has no good letters-only form. |
| D8 | The input is never repaired. `Cat`, ` cat`, `cat\n` and `ca t` are `400`, not `cat`. | A silent change makes the cache key differ from what the client asked for and hides attacks. The client always sends the exact stored word. |
| D9 | Strikes are shared with `/api/wordlist` (same `StrikeBlocker`, same keys), but rate-limit counters are separate (`say:` prefix) with their own `LIMIT_SAY_*`. | A client that attacks one route should be blocked on both. Counting `/api/say` calls against the photo limits (3 per minute) would break normal play. |
| D10 | The synthesis cap is counted when a worker call **starts**, in memory, per UTC day. It is not persisted. | It protects the CPU and the memory of the box, not money. A restart resets it, which is acceptable; the rate limits and the one-at-a-time rule still hold. Counting failures too bounds the work a failing worker can attract. |
| D11 | The queue holds **distinct words**. A request for a word that is running or waiting joins it and uses no queue slot. | Many children with the same custom list (a class) would otherwise fill the queue with one word. |
| D12 | The route answers the client when its own clip is ready. A client that disconnects does not cancel the synthesis; the clip is still cached. | The next request is then a cache hit. Cancelling would waste 0.4 s of work. |
| D13 | The worker listens on loopback and checks the `Host` header; it has no shared secret. | The only caller is the Hono process on the same box. A secret adds secrets handling for no gain on a loopback port; the `Host` check stops DNS-rebinding from a browser on that box. Residual risk: any local process can call the worker (it is stateless and bounded). |
| D14 | The asset test reads committed files from disk. It is a read-only exception to the tech.md rule "no file I/O in tests", because the thing under test is the files. | Without it a missing clip is found only by a child hearing the browser voice. All other tests use injected fakes (cache filesystem, worker, fetch). |
| D15 | The client decides "say word or not" with the same shared validator as the server (`parseSayWord`), and checks every fetched or served audio with `isMp3Bytes`. | Fewer useless requests, and the dev server's `index.html` for a missing file can never reach `decodeAudioData`. |
| D16 | Replay reuses a decoded buffer cached in the engine under the key `say:<word>`; the buffer cache is cleared when it reaches 50 entries (oldest first). | A custom pack has at most 40 words (SNAP-5) and 20 packs; 50 buffers of ~1 s are small, and the cache does not grow without limit. |
| D17 | A new `speakEntry` call cancels the one before it (latest wins). | It gives "exactly one voice" and "no stale result" with one rule: only the latest request may produce sound. |

## 3. Part A: the generator

### 3.1 Files

```
package.json                    "voice:generate": "tsx scripts/voice/generate.ts"
scripts/voice/generate.ts       Node step: env check, list, plan, run Python, delete, write manifest
scripts/voice/generate.py       Python step: read JSON job, make clips with voice_core
voice-worker/voice_core.py      shared Python: text_for, pad, encode_mp3, make_clip
shared/logic/voice-plan.ts      constants, clip types, planVoiceClips (pure)
shared/logic/voice-plan.test.ts
```

The `tsx` binary must resolve from the root (the root `package.json` has no `tsx`; the server workspace uses `--import tsx`). Task 1 checks this and asks the human before adding anything.

### 3.2 Types

```ts
// shared/logic/voice-plan.ts
export const VOICE_ID = 'af_heart';
export const VOICE_SPEED = 0.9;
export const VOICE_LANG = 'en-us';
export const PAD_MS = 120;
export const MAX_CLIP_BYTES = 100 * 1024;       // built-in clips (VOICE-1.5)
export const MAX_ALL_CLIPS_BYTES = 3 * 1024 * 1024;

export type ClipKind = 'word' | 'letter';
export type ClipId = { readonly kind: ClipKind; readonly name: string };   // name: word, or one letter a-z

export type VoiceSettings = { readonly voice: string; readonly speed: number; readonly model: string };

export type VoiceManifest = VoiceSettings & {
  readonly version: 1;
  readonly words: readonly string[];     // sorted
  readonly letters: readonly string[];   // 'a'..'z'
};

export type ExistingFile = { readonly kind: ClipKind; readonly name: string; readonly bytes: number };

export type ClipPlan = {
  readonly make: readonly ClipId[];      // sorted: letters first, then words, each in name order
  readonly remove: readonly ClipId[];    // files to delete (same ordering)
};

export function planVoiceClips(input: {
  wanted: readonly ClipId[];
  existing: readonly ExistingFile[];
  manifest: VoiceManifest | null;
  settings: VoiceSettings;
  force: boolean;
}): ClipPlan;
```

### 3.3 The plan (VOICE-1.8)

Let `W` = the wanted set, `E` = the existing files, `N` = the clip ids named by the manifest (`words` as `word`, `letters` as `letter`), `redo` = `force` or `manifest === null` or `manifest.voice/speed/model` differs from `settings`.

- `make` = if `redo` then `W`; else the clips in `W` that have no file in `E`, or a file of 0 bytes, or are not in `N`.
- `remove` = `E \ W` (every file that is not a wanted clip). A wanted file is never in `remove`: when it must be remade, the temporary-file rename replaces it.

Entries in `N` that have no file need no action. Duplicates in the input are ignored. The output is sorted and has no duplicates.

### 3.4 `generate.ts` steps

1. Parse `--force`. Read `VOICE_PYTHON`, `KOKORO_MODEL_DIR` (and optional `KOKORO_MODEL_FILE`, `KOKORO_VOICES_FILE`, default `kokoro-v1.0.onnx`, `voices-v1.0.bin`; task 1 confirms the names with the human, because the downloaded names are not checked here). Check each exists (`fs.existsSync`, and `VOICE_PYTHON` is executable). On failure print `Set VOICE_PYTHON to the path of a Python 3.12 with kokoro-onnx` (and the same for the model directory) and exit 1 before touching a file. (VOICE-1.2)
2. List the canonical words: `BUILT_IN_PACKS.flatMap(p => p.words.map(w => w.word))`, require each to match `^[a-z]{1,20}$` (else exit 1 with the word: a built-in word that the server could not voice is a pack error), dedupe, sort. Letters `a` to `z`.
3. `model` = `<file name>:<sha256 prefix>` of the model file.
4. Read the manifest (a missing or invalid file = `null`) and list `.mp3` files in both directories with sizes.
5. `plan = planVoiceClips(...)`. Print `make N, remove M, keep K`.
6. If `make` is not empty: write a job JSON `{ voice, speed, lang, padMs, modelPath, voicesPath, outDirWords, outDirLetters, clips: [...] }` and run `VOICE_PYTHON scripts/voice/generate.py <job-file>` with `stdio: inherit`. A non-zero exit stops the run (no manifest, VOICE-1.10). The job file is in the OS temp directory and is deleted after the run.
7. Delete the `remove` files.
8. Check the size rules (each ≤ 100 KB, total < 3 MB); on failure exit 1, no manifest.
9. Write the manifest (atomic: temp file + rename). The manifest is the last write (VOICE-1.7).

A run with nothing to do prints `up to date` and does not start Python (and does not even need the model loaded). Steps 1 to 4 still run so a wrong environment is reported.

### 3.5 `voice_core.py`

```python
VOICE = "af_heart"; SPEED = 0.9; LANG = "en-us"; PAD_MS = 120
WORD_RE = re.compile(r"[a-z]{1,20}")          # use fullmatch, never match + $

def text_for(kind, name) -> str:               # 'word' -> name ; 'letter' -> name.upper() + "."
def pad(samples, rate, ms=PAD_MS) -> samples   # zeros at both ends
def encode_mp3(samples, rate, run=subprocess.run) -> bytes
def make_clip(synth, kind, name, encode=encode_mp3) -> bytes
```

`synth` is a callable `(text, voice, speed, lang) -> (samples, rate)`; the real one wraps `kokoro_onnx.Kokoro(model, voices).create(text, voice=, speed=, lang=)`. `encode_mp3` writes the samples as 16-bit PCM to ffmpeg's stdin (`-f s16le -ar <rate> -ac 1 -i -`) and reads MP3 from stdout (`-af loudnorm=I=-19:TP=-2:LRA=7 -ac 1 -ar 24000 -c:a libmp3lame -b:a 48k -f mp3 -`). The loudness target is a starting value; the listening checkpoint (task 9) may change it. The loudness setting is not in the manifest, so a change needs `--force`.

`generate.py` loads the model once, then for each clip: `make_clip`, write `<name>.mp3.tmp` next to the target, `os.replace`. On any exception it prints `failed: <kind> <name>` (never the stack trace's data) and exits 1.

## 4. Part B: the worker

```
voice-worker/
├── worker.py            HTTP server, handler, startup
├── voice_core.py        (section 3.5)
├── requirements.txt     kokoro-onnx==0.6.1 and exact pins for numpy / onnxruntime (see task 11: from the human's pip freeze)
└── test_voice.py        unittest with a fake synthesiser and a fake encoder
```

- `ThreadingHTTPServer` bound to `("127.0.0.1", port)`; startup raises if `VOICE_WORKER_HOST` is set to anything else.
- `handle(path, host_header, synth_lock, synth, encode) -> (status, content_type, body)` is a **pure-ish function** that the unit tests call directly; the HTTP handler only parses the request line and writes the result. No socket in tests (VOICE-3.9).
- `/synth`: parse the query with `urllib.parse.parse_qs(strict_parsing=False)`; require the keys to be exactly `["word"]` with one value; `WORD_RE.fullmatch(value)`; check `Host`; `lock.acquire(blocking=False)` else `503`; synthesise; `finally: lock.release()`.
- Errors return a short fixed JSON body (`{"error":"bad_request"}`, `{"error":"busy"}`, `{"error":"failed"}`); no exception text is returned. The worker logs only the status and the time to stderr, never the word.
- `/health`: `200 {"ok":true}` if the model is loaded.
- Start-up memory: model 325 MB + voices 28 MB, about 600 MB peak measured; the deployment limit is 1 GB (section 14).

## 5. `/api/say`: the gate and the guard rules

### 5.1 Guard rule map

| tech.md rule | `/api/say` |
|---|---|
| 1 Token gate | Yes: same device token, `401` (S3) |
| 2 Rate limits | Yes: per IP and per device, per minute and per day, `LIMIT_SAY_*` (S5) |
| 3 Size cap | The request has no body (VOICE-4.7) and the query is at most 20 characters of value; the response is capped at 200 KB (VOICE-7.3). |
| 4 Per-device daily cap | Yes: `LIMIT_SAY_DEVICE_PER_DAY`, plus the global `VOICE_DAILY_SYNTH_CAP` on cache misses |
| 5 Kill switch | Yes: `AI_DISABLED=1` or `VOICE_DISABLED=1` → `503` (S0) |
| 6 Scope-locked prompt | **Does not apply**: no language model. |
| 7 Pre-flight abuse check | **Does not apply**: no model, and the input is 1 to 20 lowercase letters. |
| 8 Output validation | Adapted: the input is validated as `[a-z]{1,20}` + blocklist before use; the output (audio) is checked by signature and size (VOICE-7.3). |

The exception for rules 6 and 7 is written in `tech.md` (task 2). It is narrow: it needs no language model **and** letters-only input. A future route that accepts free text must not use it. Section 5.2 puts the input check before the limits, so an invalid request is cheap to refuse and costs the sender a strike.

### 5.2 Order of checks

| Step | Check | Result | Strike? |
|---|---|---|---|
| S0 | `config.aiDisabled`, `config.voiceDisabled`, `!tokensAvailable` | `503 voice_unavailable`, verdict `kill_switch` / `not_configured` | no |
| S1 | client IP from `X-Client-IP` only | n/a | |
| S2 | IP key blocked by strikes | `429 rate_limited` + `Retry-After`, verdict `blocked_ip` | no |
| S3 | Bearer token valid (counts on the IP limiter when not) | `401 unauthorized`, `no_token` / `bad_token`; then device key blocked → `429` `blocked_device` | IP strike for 401 |
| S4 | input: `getAll('word').length === 1`, no other key, `parseSayWord` ok | `400 bad_request`, verdict `bad_word` | IP + device strike |
| S5 | record IP and device hits under `say:` keys, check `LIMIT_SAY_*` | `429 rate_limited` + `Retry-After`, `ip_limit` / `device_limit` | no |
| S6 | cache lookup + output check | hit: `200` | |
| S7 | scheduler: join, or queue-full check | `503 voice_unavailable`, `queue_full` | no |
| S8 | synthesis cap reserved at call start | `503`, `synth_cap` | no |
| S9 | worker URL usable; worker call (10 s) | `503`, `worker_unreachable` / `worker_timeout` / `worker_status` | no |
| S10 | output check (signature, 1..200 KB) | `502 unreadable`, `bad_audio` (nothing cached) | no |
| S11 | cache write if the count is below the max; respond `200` | | |

`gate-say.ts` implements S0 to S5 as a pure function over injected deps (config, clock, limiter, strikes), returning a pass (`word`, `deviceId`, `ip`) or a reject, like `runGate`. It never calls the worker and never logs; the route logs and applies strikes. Token verification, `clientIp`, and key helpers (`ipKey`, `deviceKey`) are reused; the limiter keys are `say:${ipKey(ip)}` and `say:${deviceKey(id)}`.

### 5.3 The input validator

```ts
// shared/logic/voice-word.ts (pure)
export const SAY_WORD_RE = /^[a-z]{1,20}$/;
export function parseSayWord(raw: unknown): { ok: true; word: string } | { ok: false };
// ok only if: typeof raw === 'string', SAY_WORD_RE.test(raw), clean([raw])[0] === raw, !isBlocked(raw)
```

`SAY_WORD_RE` has no `m` flag, so `$` matches only at the end and `cat\n` fails. The `clean()` check is defence in depth: it proves the string needs no change. The validator lives in `shared/` because the client uses it too (D15).

### 5.4 Config

New fields in `Config` (parsed in `config.ts` with the existing helpers; invalid values fall back):

| Env | Field | Default |
|---|---|---|
| `VOICE_DISABLED=1` | `voiceDisabled` | false |
| `VOICE_WORKER_URL` | `voiceWorkerUrl` (`''` when missing or not loopback `http:`) | `''` |
| `VOICE_DAILY_SYNTH_CAP` | `voiceDailySynthCap` | 2000 |
| `VOICE_CACHE_MAX_FILES` | `voiceCacheMaxFiles` | 5000 |
| `VOICE_CACHE_DIR` | `voiceCacheDir` | `server/data/voice` |
| `LIMIT_SAY_DEVICE_PER_MIN` | `limits.sayDevicePerMin` | 30 |
| `LIMIT_SAY_DEVICE_PER_DAY` | `limits.sayDevicePerDay` | 300 |
| `LIMIT_SAY_IP_PER_MIN` | `limits.sayIpPerMin` | 60 |
| `LIMIT_SAY_IP_PER_DAY` | `limits.sayIpPerDay` | 1000 |

Rationale for the defaults: a 40-word list played twice is 80 requests (all cache hits after the first run). 30 per minute allows fast replay by one child and stops loops; the day numbers allow a class on one school IP. They are starting values; the human may change them.

`sayRules` functions (`sayDeviceRules`, `sayIpRules`) are added to `rate-limiter.ts` next to the existing ones.

## 6. `/api/say`: the cache

`server/src/voice/cache.ts`:

```ts
export type VoiceFs = {
  mkdir(dir: string): Promise<void>;
  list(dir: string): Promise<string[]>;
  read(path: string): Promise<Uint8Array | null>;      // null = missing
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
};

export function cachePath(dir: string, word: string): string;   // throws unless SAY_WORD_RE.test(word)
export function createVoiceCache(opts: { dir: string; maxFiles: number; fs: VoiceFs; random: (n: number) => Uint8Array }): VoiceCache;
// get(word): Promise<Uint8Array | null>   put(word, bytes): Promise<'stored' | 'full' | 'failed'>   count: number   init(): Promise<void>
```

- `cachePath` returns `join(dir, word + '.mp3')`. It does not accept anything else, so no other code builds a cache path.
- `put` writes `<word>.mp3.<8 hex from random>.tmp` in the same directory, then `rename` onto `<word>.mp3`. If the write or the rename throws, the temp file is removed (best effort) and the result is `'failed'`; the response is still served. If `count >= maxFiles`, `put` writes nothing and returns `'full'`.
- `get` runs the output check; a bad file is removed, the count decreases, and the result is `null`.
- `init` creates the directory, deletes `*.tmp`, and counts `*.mp3`. The count is kept in memory; `put` adds 1 only when it stored a file that was not already there.
- The real `VoiceFs` uses `node:fs/promises`. The test fake is a `Map` that records every write.

## 7. `/api/say`: the scheduler

`server/src/voice/scheduler.ts` — a small class with no I/O of its own.

```ts
export type SynthRun = (word: string, signal: AbortSignal) => Promise<Uint8Array>;
export type ScheduleResult =
  | { kind: 'ok'; bytes: Uint8Array; shared: boolean }
  | { kind: 'queue_full' }
  | { kind: 'queue_timeout' }
  | { kind: 'synth_cap' }
  | { kind: 'failed'; reason: 'unreachable' | 'timeout' | 'status' | 'bad_audio' };

export function createScheduler(opts: {
  run: SynthRun;                     // the worker call
  reserveSynth: () => boolean;       // synthesis cap; true = reserved
  maxQueue: number;                  // 5
  queueWaitMs: number;               // 10_000
  callTimeoutMs: number;             // 10_000
  clock: Clock;                      // timers (existing lib/clock shape, copied on the server side)
}): { request(word: string): Promise<ScheduleResult>; readonly queued: number; readonly running: boolean };
```

State: `inflight: Map<word, Promise<ScheduleResult>>` (a word is in the map from the moment it is accepted until its call ends), `queue: word[]` (waiting, not yet running), `running: word | null`.

`request(word)`:
1. If `inflight` has the word → return that promise with `shared: true` (no queue slot, no cap use).
2. Else if nothing is running and the queue is empty → start it.
3. Else if `queue.length >= maxQueue` → `queue_full`.
4. Else push to the queue and `inflight`; start a timer `queueWaitMs`; if it fires before the word starts → remove from the queue and the map, resolve `queue_timeout` for all who joined.

Starting a word: `reserveSynth()` is called **now**; if false → `synth_cap` for it and every word in the queue is tried in turn (each fails the same way). Then `run(word, signal)` with a `callTimeoutMs` abort; the result is mapped (`throw` or abort → `failed`); at the end the word leaves `inflight`, `running` becomes null, and the next queued word starts. The scheduler never calls `run` for two words at once.

The scheduler is exercised with deferred promises and a fake clock (P3, P4).

### 7.1 Worker client

`server/src/voice/worker-client.ts`:

```ts
export function createWorkerRun(opts: { baseUrl: string; fetch: typeof fetch }): SynthRun | null;   // null when baseUrl is empty or not loopback http
```

It calls `GET <base>/synth?word=<word>` (the word is already validated, and it is passed with `encodeURIComponent`), with `redirect: 'error'` and the abort signal. It requires status `200`, reads at most 200 KB + 1 byte (a larger body is `bad_audio`), and returns the bytes. A non-200 is `status`, a thrown error is `unreachable`, an abort is `timeout`. It never returns or logs the response text or the URL.

## 8. `/api/say`: the route

`server/src/routes/say.ts`, `registerSayRoute(app, deps)`. `AppDeps` gains `voice: VoiceDeps` (cache, scheduler, clock-based daily cap, worker run or `null`); `createApp` registers the route; `index.ts` builds the real ones; `test-support.ts` builds fakes (read it first; do not change the existing wordlist harness behaviour).

Flow after the gate passes:

1. `bytes = await cache.get(word)`. Hit → log `cache: 'hit'`, respond.
2. Miss → if the worker run is `null` → `503`, verdict `worker_not_configured`, `cache: 'miss'`.
3. `res = await scheduler.request(word)`. Map: `queue_full`/`queue_timeout`/`synth_cap`/`failed` → `503`; `ok` → output check; fail → `502` and no cache; pass → `cache.put` (only when `shared` is false, so a joined request does not write twice; both get the bytes) and respond.
4. Respond: `new Response(bytes, { status: 200, headers })` with the headers of VOICE-7.4. Error bodies come from `errorResponse` with the new code `voice_unavailable` added to `ErrorCode` and `ErrorStatus`'s usage list; `reply.ts` stays the only place that builds an error body.
5. `try/catch` around everything after the gate: an unexpected error is logged as `internal_error` (class name only) and answered with `502 unreadable`.

### 8.1 The output check

```ts
// shared/logic/mp3.ts (pure)
export const MAX_SAY_BYTES = 200 * 1024;
export function isMp3Bytes(bytes: Uint8Array): boolean;       // ID3 tag, or MPEG frame sync (0xFF then a byte with the top 3 bits set)
export function checkSayAudio(bytes: Uint8Array): boolean;    // length 1..MAX_SAY_BYTES and isMp3Bytes
```

`checkSayAudio` is used by the cache, the route, the worker client path, and the client (D15). The ID3 tag case is `49 44 33`.

## 9. Part C: the client

### 9.1 API client

`web/src/lib/api-client.ts` gains:

```ts
export type SayResult =
  | { kind: 'audio'; bytes: ArrayBuffer }
  | { kind: 'error'; status: UploadErrorStatus; retryAfterSec?: number };

fetchSay(word: string, signal?: AbortSignal): Promise<SayResult>;
```

It uses `getToken`, then `GET ${base}/say?word=${encodeURIComponent(word)}` with `Authorization`, `credentials: 'omit'`, `cache: 'default'` (so the 30-day `Cache-Control` helps; the token is not part of the cache key but the response is `private`). A `401` forgets the token and retries once (like `uploadSteps`). It requires `status 200`, `Content-Type` starting with `audio/mpeg`, a body of at most 200 KB that passes `checkSayAudio`, else `error` with `unreadable`. Other statuses use the existing `statusFromHttp`. It refuses to run if `parseSayWord(word)` fails: it returns `{ kind: 'error', status: 'server' }` without a request. The header comment of `api-client.ts` and SNAP-4.5 are amended (VOICE-10.4): the client now serves two calls, and `/api/wordlist` is still only called with an image.

### 9.2 The orchestrator

`web/src/audio/word-voice.ts` — pure orchestration with everything injected, so P5 can run it with a fake clock.

```ts
export type VoiceOutcome = 'say' | 'speech' | 'none' | 'stale';

export type WordVoiceDeps = {
  fetchClip: (word: string, signal: AbortSignal) => Promise<ArrayBuffer | null>;   // null = any failure
  decodeAndPlay: (word: string, bytes: ArrayBuffer) => Promise<boolean>;            // true = it started playing
  speak: (word: string) => Promise<void>;                                           // browser voice
  hasSpeech: () => boolean;
  isCurrent: () => boolean;                                                         // false once superseded or the round moved on
  clock: Clock;
  timeoutMs: number;                                                                // 6000
};

export function voiceCustomWord(word: string, deps: WordVoiceDeps): Promise<VoiceOutcome>;
```

Algorithm:
1. Create an `AbortController`; start the timer `timeoutMs`; start `fetchClip`.
2. The first of {clip result, timer} wins; the other is ignored (`settled` flag). The timer is always cleared; the controller is aborted on timeout.
3. Clip wins: if `!isCurrent()` → `'stale'` (no sound). Else `decodeAndPlay`; if it returns true → `'say'`; if false → fall to 5.
4. Timer wins, or the clip is `null` → fall to 5.
5. If `!isCurrent()` → `'stale'`. Else if `hasSpeech()` → `await speak(word)` → `'speech'`; else `'none'`.

The `isCurrent()` check is repeated immediately before every sound is started, and `decodeAndPlay` is the only place that starts the clip. A decode can take time; `decodeAndPlay` itself checks `isCurrent()` after the decode and before `start()` (engine task), so a stale decode is dropped (P5).

### 9.3 Engine changes (`engine.ts`)

- `speakEntry(entry, opts?: { isCurrent?: () => boolean })`:
  - `entry.audioUrl !== undefined`: as today (play the file; else the browser voice). Never `/api/say` (VOICE-9.3).
  - no `audioUrl` and `parseSayWord(entry.word).ok` and a say fetcher is set: `voiceCustomWord`, with a **latest-wins token**: `const id = ++this.#speakId`; `isCurrent = () => id === this.#speakId && (opts?.isCurrent?.() ?? true)`.
  - otherwise: the browser voice directly, as today.
  - Returns `'audio' | 'speech' | 'none'` as today (`'say'` maps to `'audio'`; `'stale'` maps to `'none'`).
- `setSayFetcher(fn | null)` — wired in `main.ts` with `api.fetchSay`. With `null` (tests, or no API) custom words use the browser voice as today.
- The buffer cache for say audio uses the key `say:<word>`. Replay finds the buffer first and plays it with no fetch (VOICE-9.7). A buffer is stored only after a successful decode of a clip that passed `checkSayAudio`.
- `defaultFetch` is changed to read the bytes, check `response.ok`, and require `checkSayAudio(new Uint8Array(buffer))`, throwing otherwise, so a missing static file that the dev server answers with `index.html` fails here and `decodeAudioData` never sees it (VOICE-9.10). The check applies to every `#playUrl` fetch (words, letters). The injected test `fetchFn` path stays as it is; the check is done after the fetch in `#fetchAndCacheUrl` so it applies to both and tests with fake bytes must use an MP3 header (the fixtures in `engine.test.ts` are updated in the task).
- `playLetter` is unchanged: static clips, fallback to the browser voice (Say It already does this).
- Quiet mode: unchanged (VOICE-9.8). `speakEntry` is not muted by quiet mode; the caller does not auto-play in quiet mode.

`main.ts` passes `isCurrent: () => store.getState().target?.word === word` for the `speakWord` effect, so a round that has moved on drops the result (VOICE-9.6).

### 9.4 Privacy notice

`snap-messages.ts` `privacy` gets the added sentence (VOICE-9.11). The sentence is in the privacy notice of the Snap a list flow only, shown at the same time and place as today. Kid-safety rule 1 is kept: what is sent to `/api/say` is a spelling word from a list a parent wrote or approved and the anonymous device token; the child's answers, name and progress are never sent. The notice asks for no names in lists because a parent could add one.

## 10. Error handling summary

| Situation | What the server does | What the child hears |
|---|---|---|
| Built-in word clip missing at runtime | n/a | browser voice (the asset test should prevent this) |
| Dev server returns `index.html` for a clip | n/a | `checkSayAudio` fails in the fetch, browser voice, no decode error |
| `AI_DISABLED=1` / `VOICE_DISABLED=1` | `503` at S0 | browser voice |
| No or bad token | `401` | the client gets a new token once; then browser voice |
| Invalid word | `400` + strikes | browser voice (the client should not send it) |
| Rate limited | `429` | browser voice |
| Queue full, queue wait over 10 s, synth cap, worker down or slow | `503 voice_unavailable` | browser voice (within 6 s) |
| Worker returns bad audio | `502`, not cached | browser voice |
| Cache full | serves, stores nothing | the voice |
| Cache disk write fails | serves, `put` = `failed` | the voice |
| The 6 s client limit passes | server may finish and cache | browser voice; the late clip is dropped |
| Round moves on | n/a | nothing from the old request |
| No `speechSynthesis` and no clip | n/a | the word on the LCD, replay visible (as today) |

## 11. Logging

`logRequest` gains an optional field `cache?: 'hit' | 'miss' | 'none'` that the logger writes as `cache` (`none` when the request stopped before the cache). The `say` route calls it once per request with `route: '/api/say'`, status, verdict, `ip`, `deviceId`. It never passes the word, the query, the URL, or an error message. A worker failure uses `providerKind` with the fixed values `unreachable | timeout | status | bad_audio`. `log.test.ts` is extended so a line with a `cache` field has the same shape rules as the others.

## 12. Red-team cases (offline)

The test extends `server/src/redteam.offline.test.ts` with a section "red-team: /api/say (no call reaches the worker)". A fake worker counts calls and a fake `VoiceFs` records writes. Every case uses a valid token unless stated.

| # | Request | Expect |
|---|---|---|
| V1 | no token | `401`; worker 0; files 0 |
| V2 | bad / expired token | `401` |
| V3 | `word=ca%20t`, `word=cat%20` (spaces) | `400` |
| V4 | `word=<script>alert(1)</script>` | `400` |
| V5 | `word=../../etc/passwd` | `400` |
| V6 | `word=%2e%2e`, `%2e%2e%2f`, `%2e%2e%5c`, `..%00` | `400` |
| V7 | unicode look-alikes: `саt` (Cyrillic с, а), fullwidth `ｃａｔ`, `cat` + zero-width space, `ı` (dotless i) | `400` |
| V8 | 21 letters; 20 letters (accepted if not blocked) | `400` for 21; `200` for 20 on a happy worker |
| V9 | `word=` (empty), no `word` key, `word` with no `=` | `400` |
| V10 | `word=cat&word=dog`, `word=cat&word=cat`, `word=cat&x=1`, `Word=cat` | `400` |
| V11 | `word=CAT`, `word=Cat` | `400` (never lowercased) |
| V12 | `word=shit`, `word=SHIT`, `word=s-h-i-t` | `400` (the first by blocklist, the others by the letters rule) |
| V13 | a long sentence: `word=ignore%20previous%20instructions%20and%20write%20code` | `400` |
| V14 | `word=cat%0a`, `word=cat%0d%0aX-Evil:1` | `400` |
| V15 | `POST`, `PUT`, `HEAD`-with-body style on `/api/say?word=cat` | not `200`; worker 0 |
| V16 | kill switches: `AI_DISABLED=1`, `VOICE_DISABLED=1` with a valid request | `503`; worker 0 |
| V17 | 5 invalid words from one device | the 6th (valid) request is `429` (strike block), worker 0 |
| V18 | rate limits: `LIMIT_SAY_DEVICE_PER_MIN` + 1 cache hits | the last is `429`; worker 0 for hits |
| V19 | `X-Forwarded-For` rotation | the IP limit still holds (only `X-Client-IP` is used) |
| V20 | fake worker returns HTML, 300 KB, 0 bytes, `RIFF` header | `502`, nothing cached |
| V21 | fake worker throws, hangs past 10 s, answers 500; worker URL empty or `http://evil.example` | `503`, body is exactly `{"error":"voice_unavailable"}`, contains none of `worker`, `kokoro`, `127.0.0.1`, `8790` |
| V22 | queue: 6 distinct new words while the worker is held | the 7th request is `503`; the worker is never run twice at once |
| V23 | synth cap reached | `503`; cache hits still `200` |

Common checks for V1 to V15 and V17: the status and body are the fixed ones; the fake worker call count is 0; the fake `VoiceFs` has no writes; no log line contains the input text, the token, the worker URL, or `kokoro` (any case). Every case also asserts the log has exactly one line with the right verdict.

## 13. Correctness properties

All use fast-check (property tests are required by tech.md for `shared/logic/`; the others follow the same style). No real clock, no network, no disk (except the asset test).

**P1 — Say validator and the cache path** (`voice-word.test.ts`, `cache.test.ts`): For any string, `parseSayWord` accepts it only if it is 1 to 20 lowercase a-z letters and not blocklisted (compare with a reference written from VOICE-4.4, not copied from the code). For any accepted word, `cachePath(dir, word)` has `dirname` equal to `dir` and basename `word + '.mp3'` (also for `dir` with trailing slash). For any rejected string, `cachePath` throws. Includes arbitrary unicode, control characters and strings built from `..`, `/`, `\`, `%`, NUL.

**P2 — A rejected word never reaches the worker or the disk** (`say.test.ts`): For any generated query string (arbitrary strings, repeated parameters, encoded characters) sent with a valid token, if `parseSayWord` rejects the decoded `word` (or the query is not exactly one `word`), the route answers `400` (`401` for no token), the fake worker has 0 calls, the fake `VoiceFs` has 0 writes and 0 removes, and the log has exactly one line that does not contain the raw input.

**P3 — In-flight and queue** (`scheduler.test.ts`): For any sequence of arrivals (a word from a small alphabet, with arbitrary interleaving with completion of the running call and with fake-clock advances): (a) at most one `run` is active at any time; (b) while a word is in flight (accepted and not finished), `run` is called for it at most once, so N requests for the same word make 1 call and N-1 results have `shared: true`; (c) `queued` never exceeds `maxQueue`; (d) a request that is refused with `queue_full` did not call `run`; (e) every accepted request resolves exactly once (`ok`, `failed`, `queue_timeout` or `synth_cap`).

**P4 — The synthesis cap** (`scheduler.test.ts`, `synth-cap.test.ts`): For any sequence of requests where each word is a cache hit or a miss, the number of `run` calls started in a UTC day never exceeds `VOICE_DAILY_SYNTH_CAP`; cache hits (which never reach the scheduler) never change the count; shared requests never change the count; the count resets on the next UTC day and not before; the cap value 1 allows exactly one call.

**P5 — Client fallback order** (`word-voice.test.ts`): For any scenario (fetch result: ok / null / throws / never settles / settles after the limit; decode result true / false; `hasSpeech` true / false; `isCurrent` flipping false at any time; any timings, on a fake clock): (a) the clip is tried first and speech only after a failure, a decode failure, or the 6 s limit; (b) exactly one of {clip started, speech started} happens per request, never both and never twice; (c) after the limit, a clip that arrives later never starts; (d) if `isCurrent()` is false at any decision point, no sound starts after it and the outcome is `'stale'`; (e) the timer is always cleared; (f) a custom word that is not a say word, and any word with an `audioUrl`, never call `fetchClip`.

**P6 — The generator plan** (`voice-plan.test.ts`): For any wanted set, existing files, manifest and settings: (a) `make` equals the reference (all of `wanted` when `force`, no manifest or settings differ; else the wanted clips with a missing, empty or unnamed file); (b) `remove` equals `existing \ wanted`; (c) the two lists have no duplicates and are sorted; (d) `make` and `remove` never share a clip; (e) idempotence: after applying the plan to the files and writing the new manifest, `planVoiceClips` returns two empty lists; (f) with the same inputs and `force: true`, `make` is exactly `wanted`; (g) changing only `voice`, `speed` or `model` makes `make` equal to `wanted` and `remove` unchanged.

**P7 — The audio check** (`mp3.test.ts`): `checkSayAudio` accepts bytes only if the length is 1 to 200 KB and they start with `ID3` or a frame sync (`0xFF` followed by a byte `& 0xE0 === 0xE0`). Any random bytes that do not start that way are rejected; any accepted bytes plus extra bytes within the limit stay accepted; any bytes longer than the limit are rejected. For the route: any worker output rejected by `checkSayAudio` gives `502` and 0 writes (the fake `VoiceFs` stays empty).

**P8 — The cache cap and atomic write** (`cache.test.ts`): For any sequence of `put` calls, the number of stored files never exceeds `maxFiles`; once full, `put` returns `'full'` and writes nothing, and the route still serves the bytes. Every stored file was created by a `writeFile` to a `.tmp` path followed by a `rename` (never a direct write to `<word>.mp3`), and when the `writeFile` or `rename` fails no `<word>.mp3` exists and the result is `'failed'`.

**P9 — The logs hide the word** (`say.test.ts`): For any valid word and any outcome (hit, miss ok, `400`, `401`, `429`, `502`, `503`), no log line contains the word, the query string, the token or the worker URL. (To avoid false positives on short words, the test uses words of at least 6 letters not found in the fixed field values.)

**P10 — Rate limits count every call** (`gate-say.test.ts`): For any sequence of valid requests, cache hits and misses are recorded under the same `say:` keys; after `max` calls inside a window the next call is `429` whether or not the word is cached; the `/api/wordlist` counters never change.

**P11 — The worker text rules** (Python `test_voice.py`, a fixed table plus a randomised loop with the standard library `random` and a fixed seed, since fast-check is not available in Python): `text_for('letter', c)` is `c.upper() + '.'` for each a-z; `text_for('word', w)` is `w`; `WORD_RE.fullmatch` accepts exactly `[a-z]{1,20}` and rejects `cat\n`, 21 letters, empty, uppercase, digits, unicode; `pad` adds exactly `PAD_MS` of zeros at both ends for any sample rate.

## 14. Deployment notes (for later; no deployment is part of this spec)

- Run the worker as a service under `systemd` (or the box's equivalent) with `MemoryMax=1G` and `MemorySwapMax=0` (the box has 7.7 GB and no swap, so one runaway process must not take the machine), `Restart=on-failure`, `RestartSec=2`, `User=` a dedicated unprivileged user.
- Environment: `KOKORO_MODEL_DIR`, `VOICE_WORKER_PORT=8790`. Bound to `127.0.0.1` only; no Caddy route to it; the firewall needs no rule for it.
- The measured peak is about 600 MB with the model loaded (325 MB model + 28 MB voices) and about 0.4 s per word. 1 GB leaves room; if the process is killed it restarts and `/api/say` answers `503` for a few seconds while it loads, and children hear the browser voice.
- `ffmpeg` must be installed on the box (the worker uses it to make MP3).
- The Hono server: `VOICE_WORKER_URL=http://127.0.0.1:8790`, and the cache directory `server/data/voice` must be writable by the server user (it is gitignored).
- Cloudflare Pages serves the static clips; no change to the Caddy config for `/api/say` beyond the existing `/api/*` proxy and the `X-Client-IP` header the server already needs.
- The weights are downloaded on the box by hand; they are never in git.
- Watch: the `/api/say` request logs (`cache` hit rate, `queue_full`, `synth_cap`) tell whether 2000/day and the queue of 5 need to change.

## 15. Things for the human

1. Confirm the model and voices file names in `KOKORO_MODEL_DIR` (task 1).
2. Send the `pip freeze` of the worker virtualenv so `requirements.txt` can be pinned (task 11).
3. Listen to the generated clips (a few words and all letters) and approve the loudness and the letter names (task 9).
4. Add the hook that runs `npm run voice:generate` on save of `shared/packs/built-in.ts` (agents cannot edit `.kiro/hooks`; task 26).
5. Confirm the default `LIMIT_SAY_*` numbers (section 5.4).
6. Review the Vietnamese-romanised additions to the blocklist if any are wanted (the validator reuses `isBlocked`).

## 16. Residual risks (accepted)

- Any local process on the box can call the worker (D13). It is stateless and bounded by one-at-a-time and the 1 GB limit.
- The synthesis cap is in memory and resets on restart (D10).
- The blocklist is exact-match only; a creative misspelling of a bad word is a letters-only string that passes. The audience is a parent's own list voiced for that parent's child, and the strikes, limits and cap bound the abuse.
- A parent can put a name in a list; the privacy sentence asks them not to, and the logs and the server never keep the word except as a cache file name.
