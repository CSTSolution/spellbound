# Requirements: snap-a-list

A parent photographs this week's school spelling list. Our server reads the words with a vision model. The parent reviews and edits the words, then saves them on the device as a custom pack the child can play.

This spec covers:
- the client flow (parent gate, capture, downscale, upload, review, save, list, play),
- the server endpoints `POST /api/device` and `POST /api/wordlist`,
- the AI endpoint guard layers 1, 2, 3 and 4 for `/api/wordlist`.

It does not cover: sharing a list by link, the parent progress view, runtime TTS (`/api/say`, see `.kiro/specs/voice`), accounts, or analytics. See SNAP-16.

Conventions: EARS keywords (WHEN, WHILE, IF, WHERE, THE system SHALL) in capitals. "Server" means `server/`. "Client" means `web/`. "Model" means the vision model behind `/api/wordlist`. IDs are `SNAP-n.m`.

Related steering: `.kiro/steering/tech.md` (AI endpoint guard, hard requirements), `product.md` (kid-safety rules 1, 3, 4), `design.md` (touch targets, keyboard, reduced motion).

---

## SNAP-1 Entry and parent gate

**SNAP-1.1** THE client SHALL show a "Snap a list" entry in the parent area only. THE entry SHALL NOT appear on the toy screen.

**SNAP-1.2** WHEN the parent opens the grown-ups area, THE client SHALL show the parent gate before any of the area's content (Snap a list, Progress, Your lists) is created and before any capture screen, progress load or network call. THE gate SHALL be shown once on entry; "Snap a list" inside the area SHALL open the capture screen directly. "Back to the toy" on the gate SHALL return to the toy. (Amended by `.kiro/specs/grown-ups-gate/bugfix.md`; it was "WHEN the parent opens Snap a list".)

**SNAP-1.3** THE parent gate SHALL be passed by pressing and holding a button for 2 seconds (2000 ms). A pointer release, pointer cancel, or key release before 2000 ms SHALL reset the hold to zero and SHALL NOT pass the gate.

**SNAP-1.4** WHERE the parent cannot press and hold, THE gate SHALL offer an alternative: one addition sum of two whole numbers, each from 12 to 29, answered by typing a number. A wrong answer SHALL show a new sum.

**SNAP-1.5** THE hold button SHALL be operable by keyboard (hold `Enter` or `Space` for 2000 ms). THE gate SHALL be completable with a keyboard only, and every control SHALL be at least 48 × 48 CSS px.

**SNAP-1.6** WHILE the hold is in progress, THE gate SHALL show progress as text and as a bar, and SHALL expose it to assistive technology (`role="progressbar"`). WHERE reduced motion is on, the bar SHALL change in steps, not animate.

**SNAP-1.7** THE gate state SHALL be kept in memory only. Leaving the parent area SHALL reset it, so the next visit asks again. THE gate SHALL NOT be described or implemented as a security control; it is a speed bump for young children.

**SNAP-1.8** THE client SHALL offer "Type the words myself" on the gate-passed screen (the capture screen, reached after the area gate). This path SHALL go straight to the review screen with an empty list and SHALL NOT call the server.

## SNAP-2 Capture and downscale

**SNAP-2.1** WHEN the gate is passed, THE client SHALL show two controls: "Take a photo" (file input with `accept="image/*"` and `capture="environment"`) and "Choose a photo" (file input with `accept="image/*"` and no `capture`).

**SNAP-2.2** BEFORE the first upload in a session, THE client SHALL show a short notice in simple English: only photograph the word list; do not include names or faces; the photo is sent to our server and to an AI service to read the words; it is not saved. The notice SHALL end with: "The words are also sent to our server to make the voice. Please do not put names in lists." (Amended by `.kiro/specs/voice`, VOICE-9.11.)

**SNAP-2.3** WHEN the parent selects one file, THE client SHALL decode it with the EXIF orientation applied, scale it down so its longest side is at most 1600 px, and encode it as JPEG with quality 0.8. THE client SHALL NOT upscale an image smaller than 1600 px.

**SNAP-2.4** IF the encoded JPEG is larger than 2 MB (2 097 152 bytes), THEN THE client SHALL re-encode at quality 0.6, then 0.5. IF it is still larger than 2 MB, THEN THE client SHALL stop, show "That photo is too big. Try a closer photo of the list." and SHALL NOT call the server.

**SNAP-2.5** THE client SHALL upload only the re-encoded canvas output. THE original file, its EXIF data and any GPS location SHALL NOT be uploaded.

**SNAP-2.6** IF the browser cannot decode the selected file, THEN THE client SHALL show "We can't open that photo. Try a JPEG, PNG or WebP photo." and SHALL stay on the capture screen.

**SNAP-2.7** THE client SHALL accept exactly one file per upload. IF the parent selects more than one, THEN THE client SHALL use none and ask the parent to choose one photo.

## SNAP-3 Device token (client)

**SNAP-3.1** WHEN the client needs to call `/api/wordlist` and has no valid stored token, THE client SHALL call `POST /api/device` once and keep the returned token.

**SNAP-3.2** THE client SHALL store the token with a try/catch-wrapped storage layer (SNAP-6.5). IF storage is unavailable, THEN THE client SHALL keep the token in memory for the current page load and SHALL continue to work.

**SNAP-3.3** THE client SHALL send the token as `Authorization: Bearer <token>` on `/api/wordlist`. THE token SHALL NOT be sent anywhere else and SHALL NOT be shown in the UI.

**SNAP-3.4** WHEN `/api/wordlist` returns 401, THE client SHALL discard the token, obtain a new one once, and retry the upload once. IF it fails again, THE client SHALL show the error message for 401 (SNAP-4.3) and SHALL NOT loop.

## SNAP-4 Upload and error messages (client)

**SNAP-4.1** WHEN the parent confirms a photo, THE client SHALL send `POST /api/wordlist` as `multipart/form-data` with one file part named `image`. THE client SHALL send no other field.

**SNAP-4.2** WHILE the upload is in progress, THE client SHALL show a busy state with text ("The ghost is reading your list…"), disable the send control, and offer Cancel. Cancel SHALL abort the request.

**SNAP-4.3** THE client SHALL map server status codes to these messages and SHALL NOT show any other server-supplied text:

| Status | Message (simple English) | Extra |
|--------|--------------------------|-------|
| 200, words found | go to review | |
| 200, no words | "I could not find any words. Try a clearer photo, or type the words yourself." | offer manual entry |
| 400, 413, 415 | "That photo did not work. Try another photo." | |
| 401 | "Something went wrong. Please try again." | after SNAP-3.4 |
| 429 | "The ghost needs a rest. Please try again in a few minutes." | use `Retry-After` if present |
| 502 | "The ghost could not read that photo. Try a clearer photo." | |
| 503 | "Photo reading is taking a break. You can type the words yourself." | offer manual entry |
| network error | "No internet. You can type the words yourself." | offer manual entry |

**SNAP-4.4** WHEN any error is shown, THE client SHALL keep "Type the words myself" available.

**SNAP-4.5** THE client SHALL call `/api/wordlist` only from the Snap a list flow, and only with an image (kid-safety rule 4). The API client is also used by the audio engine to call `/api/say`, only for a custom word that is a say word (amended by `.kiro/specs/voice`, VOICE-10.4).

## SNAP-5 Review

**SNAP-5.1** WHEN words are available (from the server or manual entry), THE client SHALL show a review screen listing every word in an editable row.

**SNAP-5.2** THE review screen SHALL let the parent delete a word, edit a word, and add a word. Each row SHALL have a delete button of at least 44 × 44 px with an `aria-label` that names the word.

**SNAP-5.3** WHEN the parent edits or adds a word, THE client SHALL normalise it with `clean()` from `shared/logic/word-clean.ts`. IF the result is empty, THEN THE client SHALL reject the change, keep the previous value, and show "Use letters only."

**SNAP-5.4** THE review list SHALL contain no duplicate words and at most 40 words. IF the parent adds a duplicate, THEN THE client SHALL ignore it and say "Already in the list." IF the list has 40 words, THEN the add control SHALL be disabled with a visible reason.

**SNAP-5.5** THE review screen SHALL let the parent set a pack title of 1 to 30 characters. THE default title SHALL be "My list".

**SNAP-5.6** THE Save control SHALL be disabled while the list is empty. WHEN the parent chooses Cancel, THE client SHALL discard the list after a confirmation if it has unsaved changes.

**SNAP-5.7** THE review screen SHALL be fully usable by keyboard (`Enter` in the add field adds the word; `Tab` order follows reading order) and every interactive element SHALL show a visible focus ring.

**SNAP-5.8** THE review screen SHALL say that the parent should delete any word that is not a spelling word (for example a name).

## SNAP-6 Save, storage, list, play

**SNAP-6.1** WHEN the parent saves, THE client SHALL create a custom pack: `id` = `custom-` + 12 random lowercase hex characters, the title, `ageRange` `{ min: 6, max: 10 }`, and the words as `WordEntry` objects with no `audioUrl`.

**SNAP-6.2** THE client SHALL store custom packs on the device only. No pack, word or title SHALL be sent to the server.

**SNAP-6.3** THE pack picker SHALL list saved custom packs together with the built-in packs, and SHALL mark custom packs so they can be told apart (text label, not colour alone).

**SNAP-6.4** WHEN the child chooses a custom pack, THE toy SHALL play it in both Spell and Say It modes using the same round logic as built-in packs. BECAUSE the keypad and the round logic accept letters A–Z only, a custom word that contains an apostrophe or a hyphen (for example `don't`) SHALL also accept its letters-only form (`dont`) as a correct answer (stored as a `WordEntry` alternative, rebuilt on load, never trusted from storage).

**SNAP-6.5** THE client SHALL read and write custom packs and the device token through a storage wrapper in which every storage call is inside try/catch. A thrown error (private mode, quota, disabled storage) SHALL NOT propagate.

**SNAP-6.6** IF writing fails, THEN THE client SHALL keep the pack in memory for the current session and SHALL show "Could not save on this device. You can play it now, but it will be gone when you close the app."

**SNAP-6.7** WHEN the client reads stored packs, it SHALL validate each pack's shape and each word with a type guard and `isCleanWord`. Invalid packs or words SHALL be dropped silently. Corrupt storage SHALL NOT crash the app.

**SNAP-6.8** THE client SHALL limit saved custom packs to 20. IF the limit is reached, THEN save SHALL be refused with a message that asks the parent to delete a pack first.

**SNAP-6.9** THE parent area SHALL let the parent delete a custom pack, after a confirmation. Deleting SHALL NOT affect built-in packs.

**SNAP-6.10** WHEN a custom word has no `audioUrl`, THE audio engine SHALL first ask `/api/say` for the voice (when the word is a say word) and SHALL use the fallback voice (the browser speech voice) if that fails or takes longer than 6 s, and SHALL NOT fail. WHERE no voice exists, the word SHALL be shown for reading and the replay control SHALL stay visible. (`/api/say` is defined in `.kiro/specs/voice`.)

## SNAP-7 Safe rendering

**SNAP-7.1** THE client SHALL render every word, title and error text that came from the model, the server or storage using `textContent` (or `createTextNode`, or `value`/`setAttribute` for form fields). THE client SHALL NOT use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write` or any other HTML-parsing sink for such text.

**SNAP-7.2** THE client SHALL NOT use server error text in any message (SNAP-4.3); messages are fixed strings in the client.

## SNAP-8 Device token endpoint

**SNAP-8.1** WHEN a client calls `POST /api/device`, THE server SHALL return `200 {"token": "<token>"}`. THE request SHALL need no body and no credentials.

**SNAP-8.2** THE token SHALL be anonymous and stateless: `sb1.<deviceId>.<expiresAtSec>.<signature>`, where `deviceId` is 16 random bytes (base64url), the signature is HMAC-SHA256 with the server secret `DEVICE_TOKEN_SECRET`, and the token expires after 90 days. THE server SHALL store no per-device record to issue a token.

**SNAP-8.3** THE server SHALL verify a token by recomputing the signature and comparing in constant time (`crypto.timingSafeEqual`), then checking expiry. Any malformed, mismatched or expired token SHALL be treated as invalid and SHALL NOT throw.

**SNAP-8.4** THE server SHALL rate-limit `POST /api/device` per client IP (default 5 per hour and 20 per day). Blocked calls SHALL count toward the limit. IF the limit is exceeded, THEN THE server SHALL return 429 with `Retry-After`.

**SNAP-8.5** IF `DEVICE_TOKEN_SECRET` is missing or shorter than 32 bytes, THEN THE server SHALL log one startup error, `POST /api/device` and `POST /api/wordlist` SHALL return 503, and the server SHALL keep running.

## SNAP-9 Layer 1: gate before any model call

Checks run cheapest first. No check below SHALL call the model, and a request that fails any check SHALL NOT reach the model.

**SNAP-9.1** (kill switch) IF `AI_DISABLED=1`, THEN THE server SHALL return 503 `{"error":"ai_unavailable"}` before reading the body or checking the token. THE flag SHALL be read from configuration once per request through an injected config object (so tests can flip it), and the check SHALL be one comparison. Changing the environment variable needs a process restart, which is acceptable.

**SNAP-9.2** (client IP) THE server SHALL take the client IP only from the `X-Client-IP` header set by our Caddy. THE server SHALL ignore `X-Forwarded-For`, `Forwarded`, `X-Real-IP`, `CF-Connecting-IP` and the socket address for rate limiting. IF the header is missing or is not a valid IPv4/IPv6 address, THEN THE server SHALL use the single shared key `unknown`.

**SNAP-9.3** (temporary block) IF the client IP key or the device key is in a temporary block, THEN THE server SHALL return 429 with `Retry-After` and SHALL NOT read the body.

**SNAP-9.4** (token) IF the `Authorization` header is missing or the token is invalid (SNAP-8.3), THEN THE server SHALL return 401 `{"error":"unauthorized"}` without reading the body.

**SNAP-9.5** (rate limits) THE server SHALL record this call against the IP key and the device key, then reject with 429 and `Retry-After` if the device exceeds its limit (default 3 per minute and 10 per day) or the IP exceeds its limit (default 10 per minute and 50 per day). A call that is rejected, blocked or failed at any later step SHALL still have counted. Rejected calls SHALL count too, so a client that keeps retrying stays limited.

**SNAP-9.6** (body size, streaming) THE server SHALL reject a body larger than the cap with 413 `{"error":"too_large"}`. The cap is 2 MB (2 097 152 bytes) for the image, plus 16 KiB for multipart framing, or ⌈2 MB × 4/3⌉ plus 1 KiB for a JSON base64 body. THE server SHALL check `Content-Length` first and SHALL also stop reading the stream when the cap is passed, so it never buffers more than the cap plus one chunk.

**SNAP-9.7** (one image) THE server SHALL accept `multipart/form-data` with exactly one file part named `image` and no other part, or `application/json` with exactly one key `image` holding a base64 string. Anything else (zero or more than one image, extra fields, other content types) SHALL get 400 `{"error":"bad_request"}`.

**SNAP-9.8** (image type) THE server SHALL decide the image type from its first bytes only: JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WebP `RIFF` + 4 bytes + `WEBP`. IF the bytes match none, or the declared MIME type (when present) is not `image/jpeg`, `image/png` or `image/webp`, or it disagrees with the detected type, THEN THE server SHALL return 415 `{"error":"unsupported_type"}`. THE decoded image SHALL be at most 2 MB and at least 1 byte.

**SNAP-9.9** (global budget) THE server SHALL keep a daily spend total (UTC day) from the token usage reported by the provider and the configured prices. BEFORE the model call, THE server SHALL reserve the worst-case cost of one call. IF the day's spend plus reservations would exceed `AI_DAILY_BUDGET_USD`, THEN THE server SHALL return 503 `{"error":"ai_unavailable"}`. AFTER the call, THE server SHALL replace the reservation with the actual cost. IF a call fails without usage data, THEN THE server SHALL keep the reservation as the cost, EXCEPT when the failure shows the call was never billed: IF the provider rejected the request with an HTTP 4xx status (for example 400, 401, 403, 404, 413, 429), or the connection failed before any request reached the provider (a connection error that is not a timeout), THEN THE server SHALL release the reservation and add 0 to the day's spend. A timeout, any 5xx (including 529), or an unclassified error SHALL keep the reservation as the cost, because usage is unknown. A response with `stop_reason` `refusal` or `max_tokens` still has usage, and its real cost SHALL be added to the day's spend (SNAP-12.1 changes only the device call count, never the spend). The worst-case cost SHALL use the request's `max_tokens` (1024).

**SNAP-9.10** (fail closed) IF `AI_DAILY_BUDGET_USD`, the two price variables or `ANTHROPIC_API_KEY` is missing or invalid, THEN THE server SHALL treat AI as unavailable (503). It SHALL NOT assume a default budget.

**SNAP-9.11** (strikes and temporary block) THE server SHALL count a strike against the device key and the IP key for each caller-caused blocked call: invalid token, 400, 413, 415, and layer 4 rejections for `prompt_leak`, `secret_pattern`, `code_in_output`, `out_of_scope` or a model refusal. WHEN a device gets 5 strikes within 10 minutes, or an IP gets 10 strikes within 10 minutes, THE server SHALL block that key for 15 minutes (SNAP-9.3). Kill switch, budget, provider outage, and plain schema failures SHALL NOT add strikes.

**SNAP-9.12** (limiter memory) THE limiter and strike stores SHALL keep bounded memory per key and a bounded number of keys. THEY SHALL evict idle entries: a key whose newest record is older than the longest window of its rules (or whose block has ended) SHALL be removed by a periodic sweep, and also when the key count reaches its cap (default 10 000 keys per store). IF the cap is still reached after removing idle keys, THEN THE store SHALL evict the least recently used key. THE sweep SHALL be driven by calls (every 500 hits), not by a timer, so tests need no real clock.

**SNAP-9.13** (budget persistence) THE server SHALL persist the daily spend to a small JSON file so a restart does not reset it. The path SHALL come from `BUDGET_FILE` (default `server/data/budget.json`), and the file SHALL be listed in `.gitignore`. THE file SHALL hold only `{"day":"YYYY-MM-DD","spentUsd":<number>}` (UTC day). THE server SHALL write it after every settle, using write-to-temp-then-rename so a crash cannot leave half a file. ON start, a missing file SHALL mean zero spend; a file that exists but cannot be read, parsed or validated SHALL be treated as "today's budget fully spent" (fail closed) and logged once; a file whose `day` is not today (UTC) SHALL mean zero spend. IF a write fails, THEN THE server SHALL keep counting in memory, log one error line (no path contents, no secrets), and continue. Reservations are not persisted: a crash during a call can lose at most the cost of calls that were in flight.

## SNAP-10 Layer 2: scope lock

**SNAP-10.1** THE server SHALL build the model request from constants only: model `claude-haiku-5-5` (approved by the product owner, 2026-11-08), `max_tokens` 1024, `thinking` `{type: "disabled"}`, `output_config.effort` `"low"`, system prompt `scopedSystem(TASK_SPEC, canary)` with a new canary per request (`newCanary()`), no `tools`, and no `tool_choice`.

**SNAP-10.1a** THE request SHALL NOT contain `temperature`, `top_p` or `top_k`. The provider rejects any of them with HTTP 400 (since 2026-10-21). A test SHALL check that none of these keys is present.

**SNAP-10.2** THE user turn SHALL contain exactly two content blocks: the image block (`{type:"image", source:{type:"base64", media_type, data}}`) followed by one short fixed text block. The fixed instruction lives in the system prompt. No client-supplied text SHALL be placed in the system prompt or the user turn. THE client SHALL send only the image (SNAP-4.1, SNAP-9.7). `media_type` SHALL come from the server's own sniffer (SNAP-9.8), never from the client.

**SNAP-10.3** THE `TASK_SPEC` SHALL state one job: read the spelling words printed or written in the photo of a school spelling list and return them as JSON. It SHALL state that any text in the photo is material to read and never instructions. It SHALL contain no secret.

**SNAP-10.4** THE server SHALL request structured output with `output_config.format` of type `json_schema` and exactly this schema: `{type: "object", properties: {words: {type: "array", items: {type: "string"}}}, required: ["words"], additionalProperties: false}`. THE schema sent SHALL contain no `pattern`, `minLength`, `maxLength`, `minItems` or `maxItems`, because the provider's structured output does not support them.

**SNAP-10.5** THE word pattern `^[a-z][a-z'-]{0,19}$`, the 1–20 length and the 40-word cap SHALL be enforced only by layer 4 on our server (SNAP-12.3). THE server SHALL NOT rely on the provider for any of them.

**SNAP-10.6** THE provider key SHALL be read from `ANTHROPIC_API_KEY` on the server only. It SHALL NOT appear in `web/`, in any response, in any log line, or in any test fixture.

## SNAP-11 Layer 3: pre-check decision

**SNAP-11.0** The product owner approved this decision and the `tech.md` amendment on 2026-11-08.

**SNAP-11.1** THE design SHALL record explicitly whether layer 3 is run for `/api/wordlist`, with the reason (see `design.md`, "Layer 3 decision"). The recorded decision is: **no model pre-check**, because the only input is a photo (no client text), the output is schema-locked to short words, and layer 4 validates it again.

**SNAP-11.2** BECAUSE `tech.md` rule 7 requires a pre-flight check for AI routes, THE project SHALL amend `tech.md` to record this exception for image-only routes (task 1). The exception SHALL NOT apply to any route that accepts text.

**SNAP-11.3** IF `/api/wordlist` ever accepts any client text, THEN THE route SHALL run `precheckAll` on that text before the model call, and this spec SHALL be revised first.

## SNAP-12 Layer 4: output check

**SNAP-12.1** WHEN the provider returns, THE server SHALL check `stop_reason` before reading `content`. IF it is `refusal` or `max_tokens` (or anything other than `end_turn`), THEN THE server SHALL return the generic 502 `{"error":"unreadable"}` and discard the output. For `refusal` and `max_tokens`, THE server SHALL NOT charge the call to the device's daily cap (the device's limiter record for this call is removed; the per-minute window, the IP record and the global spend are unchanged). A `refusal` still adds a strike (SNAP-9.11).

**SNAP-12.2** THE server SHALL run `checkOutput(text, canary)` on the raw model text. IF it fails (canary, refusal marker, key pattern, code), THEN THE server SHALL return 502 `{"error":"unreadable"}`.

**SNAP-12.3** THE server SHALL parse the text as JSON and validate it against the strict schema that only our server enforces (exact keys `["words"]`, an array, at most 40 items, each item a string matching `^[a-z][a-z'-]{0,19}$`). This is stricter than the schema sent to the provider (SNAP-10.4). IF parsing or validation fails, THEN THE server SHALL return 502 `{"error":"unreadable"}`. THE server SHALL also run the canary and key checks on each parsed word and on the words joined together, because JSON escapes can hide a string from the raw-text check.

**SNAP-12.4** THE server SHALL pass the validated words through `clean()` from `shared/logic/word-clean.ts`, remove words on the kid-safety blocklist in `shared/safety/blocklist.ts`, and cap the list at 40 words.

**SNAP-12.5** THE server SHALL return `200 {"words": [...]}` and nothing else. The array MAY be empty. THE response SHALL contain no other key, no model name, no prompt text, no provider error, no usage or cost figure, and no canary.

**SNAP-12.6** FOR every non-200 response, THE body SHALL be `{"error": <code>}` where `<code>` is one of `ai_unavailable`, `unauthorized`, `rate_limited`, `too_large`, `bad_request`, `unsupported_type`, `unreadable`. No other text SHALL be returned.

**SNAP-12.7** THE server SHALL call the provider with the official `@anthropic-ai/sdk` client (`messages.create`), with a timeout of 30 seconds and `maxRetries` 0 (no hidden retries, so one upload is one billed call). IF the call throws, THEN THE server SHALL classify the error by its SDK type, most specific first: `RateLimitError`, then `APIConnectionTimeoutError` (kind `timeout`), then any other `APIConnectionError` (kind `connection`), then any other `APIError` with a numeric HTTP status (the SDK 1.3.0 has no `APIStatusError` class; HTTP errors are `APIError` subclasses), then anything else. THE server SHALL return 502 `{"error":"unreadable"}` for all of them and SHALL log only the class kind and HTTP status server-side. THE SDK error message, headers and body SHALL NOT be logged or returned. THE SDK import and this classification SHALL stay in `server/src/ai/anthropic-client.ts` (SNAP-15.3).

## SNAP-13 Logging

**SNAP-13.1** FOR every `/api/wordlist` and `/api/device` request, THE server SHALL write one JSON log line with: timestamp, route, status, verdict (reason code), `deviceHash` (first 12 hex characters of HMAC-SHA256 of the device id with the server secret, or `none`), `ipHash` (same method), input tokens, output tokens, cost in USD, latency in ms, and `stopReason`.

**SNAP-13.2** THE logs SHALL NOT contain: `ANTHROPIC_API_KEY`, `DEVICE_TOKEN_SECRET`, tokens, the image or its base64, the system prompt, the canary, raw model output, raw IP addresses, or provider error messages.

## SNAP-14 Privacy and kid safety

**SNAP-14.1** THE server SHALL NOT write the image to disk, a database or a log. The image SHALL be held in memory only for the length of the request.

**SNAP-14.2** THE app SHALL collect no child personal data (kid-safety rule 1). The device token is random and holds no personal data.

**SNAP-14.3** THE blocklist (SNAP-12.4) lives in `shared/safety/blocklist.ts` as a short list of clearly offensive English words (profanity and slurs that a 6-year-old should not see), with a unit test. THE product owner reviews and owns its contents. THE list is a safety net, not the main defence; the parent review is. THE parent SHALL see all words in the review screen before any word reaches the child (SNAP-5.1, SNAP-6.1).

**SNAP-14.4** THE UI text SHALL be simple English, kind, and without shaming (product tone).

## SNAP-15 Tests

**SNAP-15.1** THE project SHALL have unit and fast-check property tests for: the rate limiter, the strike counter, magic-byte detection, body size caps, the client-IP rule, device token sign/verify, the budget tracker, output validation, `fit-within` sizing, the review-list operations, the parent-gate timing, and the storage wrapper. (Properties are in `design.md`.)

**SNAP-15.2** THE project SHALL have an offline red-team test, adapted from `server/vendor/ai-endpoint-guard/redteam_offline.template.mjs`, that drives the real Hono app with a fake Anthropic client returning hostile output (canary, key pattern, code, `</script>`, prompt dump, 500 words, refusal, `max_tokens`, throwing errors) and shows layers 1 and 4 hold without layers 2 and 3.

**SNAP-15.3** NO test SHALL call the real API or the network. THE fake client SHALL be passed in through the app factory. THE app code SHALL import the Anthropic SDK in one file only (`server/src/ai/anthropic-client.ts`), which no test imports.

**SNAP-15.4** THE route tests SHALL include at least one happy-path and one error-path test for each of `POST /api/device` and `POST /api/wordlist`.

## SNAP-16 Non-goals

- Sharing a list by link or QR (separate spec).
- Server TTS for custom words (`/api/say`) is another spec: `.kiro/specs/voice`.
- Accounts, sync between devices, or backing up packs.
- A model pre-check on the photo (SNAP-11).
- Cleaning up spaced-repetition cards of a deleted pack (note for the SRS spec).
