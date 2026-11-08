# Bugfix spec: Snap a list looks frozen on a slow read, and can wait forever

## Current behaviour

Evidence: the live test on Nov 8 (recorded in `docs/KIRO-LOG.md`, snap-a-list
task 39). Reading a photo took 9 s for a clear list, 20 s for a messy one and
2 s for a short one. The server's own provider timeout is 30 s
(`server/src/ai/anthropic-client.ts`, `REQUEST_TIMEOUT_MS`).

1. In Snap a list (`SnapListScreen.ts`, `showBusy`) the parent sees one static
   line, "The ghost is reading your list…", for the whole wait. At 15–20 s it
   looks frozen.
2. The client has no timeout. `api-client.ts` (`uploadList`, `sendOnce`,
   `getToken`) only stops when the parent presses Cancel. If the server or the
   network hangs, the busy screen stays forever.

## Expected behaviour

1. The busy line changes as time passes. All strings are fixed and live in
   `web/src/lib/snap-messages.ts`. They are announced by the existing
   `role="status"` `aria-live="polite"` element.

   | Time on the busy screen | Line |
   |---|---|
   | 0 s | "The ghost is reading your list…" (unchanged) |
   | after 8 s | "Messy lists take a little longer. Still reading…" |
   | after 20 s | "Almost there…" |

2. The client has a deadline of 45 s from the start of the upload, token
   request included. (The server's timeout is 30 s, plus upload time.) When it
   passes, the request is aborted and the parent sees "That took too long. Try
   again, or type the words yourself." The type-it-yourself option is offered
   as the main button, the same as for `unavailable` and `network`.
3. A timeout is a new `UploadErrorStatus`, `'timeout'`. It is distinct from
   `'aborted'` (the parent's Cancel). Cancel still shows "Stopped. You can try
   again."
4. All timers are cleared when the result arrives, on Cancel, on timeout and
   when the screen is destroyed (the toy-lifecycle destroy path). No message
   is updated after the screen has moved on.
5. The downscale step counts toward the busy time (the message timers) but not
   toward the 45 s network deadline, which starts when `uploadList` starts.

Tone (design.md): simple, kind English. No server text is ever shown.

## Reproduction steps

1. Open Grown-ups → Snap a list and pass the gate.
2. Choose a photo of a messy list (about 20 s to read). The line never
   changes, so it looks stuck.
3. Make the server hang (stop it after the upload starts, or throttle the
   network). The busy screen never ends. Only Cancel gets out.

## Root cause

- `showBusy` wrote `MSG.busy` once and had no timers, so the screen could not
  show progress.
- `uploadList` passed only the parent's `AbortSignal` down. Nothing else could
  abort a request, so a hung fetch had no upper bound. There was no status for
  "too slow" either, so even a deadline would have been reported as `network`
  or `aborted`.
- The live test measured 20 s for a messy photo, so the delay is normal, but
  the UI treated every wait as the same.

## Fix

### 1 — `web/src/lib/clock.ts` (new): injectable timers

`Clock = { setTimeout(fn, ms): unknown; clearTimeout(handle): void }` and
`defaultClock`, which calls the global timers when used (not when the module
loads), so fake timers work whenever they are installed.

### 2 — `snap-messages.ts`

- `MSG.busySlow`, `MSG.busyAlmost` and `MSG.timeout` (the strings above).
- `BUSY_SLOW_AFTER_MS = 8_000` and `BUSY_ALMOST_AFTER_MS = 20_000`.
- `uploadErrorMessage('timeout')` returns `MSG.timeout`. The `switch` stays
  exhaustive, so a missing status is a compile error.

### 3 — `api-client.ts`

- `UploadErrorStatus` gains `'timeout'`.
- `ApiClientDeps` gains optional `clock` (default `defaultClock`) and
  `deadlineMs` (default `UPLOAD_DEADLINE_MS = 45_000`).
- `uploadList` creates a plain `AbortController`. It listens for the parent's
  `abort` (no `AbortSignal.any`, no `AbortSignal.timeout`) and starts a
  `clock.setTimeout` that sets a `timedOut` flag and aborts the controller.
  The token request, the upload and the one 401 retry all use the controller's
  signal, so one deadline covers every step.
- The existing steps move to an internal `uploadSteps(image, signal)`.
- Mapping: an `aborted` result becomes `timeout` only when the deadline fired
  and the parent's signal is not aborted. A parent abort stays `aborted`.
- A `finally` block always clears the timer and removes the parent listener.
  An already-aborted parent signal returns `aborted` before anything starts.
- The public `getToken` is unchanged. Only `uploadList` has the deadline.

### 4 — `SnapListScreen.ts`

- New optional dependency `clock?: Clock` (default `defaultClock`).
- `showBusy` writes `MSG.busy`, then schedules two timers (8 s, 20 s) that
  update the same status element. Each checks `alive` first.
- The timers are cleared in `cleanupStage()`, which every stage change calls
  (`setStage`) and the destroy function calls. So result, Cancel, timeout,
  "too big" and destroy all clear them with no extra code at each exit.
- The timers start in `showBusy`, before the downscale, so the downscale
  counts toward the busy time but not the 45 s deadline.
- `timeout` joins `unavailable` and `network` in offering manual entry.

### 5 — No change

The server, `main.ts` (defaults are used), `.env` files, `.git`,
`node_modules` and the steering files are untouched. No new runtime
dependency.

## Tests

Vitest, with `vi.useFakeTimers()`. No network.

`web/src/lib/api-client.test.ts` (new `uploadList deadline` block; responses
are plain objects so nothing waits on a real timer):

| Test | Verifies |
|---|---|
| a fetch that never resolves | `{ kind:'error', status:'timeout' }` at 45 s (not at 44.999 s); the fetch's signal is aborted; no timers left |
| parent abort at 10 s | `aborted`, not `timeout`; timer gone; nothing fires later |
| already-aborted parent signal | `aborted`, fetch never called |
| response at 44 s | words; no timers; the signal is never aborted afterwards |
| hung `/api/device` | `timeout` at 45 s; the token request's signal is aborted |
| 30 s token + 20 s upload | `timeout` (one deadline covers both); both signals aborted |
| injected clock | `setTimeout` called once with 45 000; `clearTimeout` gets the same handle |
| parent listener | removed when the upload finishes |
| property (fast-check, 100 runs) | for any response time t in [0, 60] s: words when t < 45 s, `timeout` when t ≥ 45 s, and `vi.getTimerCount() === 0` |

`web/src/lib/snap-messages.test.ts` (new):

| Test | Verifies |
|---|---|
| `uploadErrorMessage('timeout')` | the fixed timeout line; differs from the cancel line |
| every `UploadErrorStatus` | a non-empty message with no markup (a `Record<UploadErrorStatus, true>` makes the list exhaustive at compile time) |
| busy lines | the three fixed strings and the 8 s / 20 s constants |

`web/src/screens/SnapListScreen.test.ts` (new `busy messages and timeout`
block):

| Test | Verifies |
|---|---|
| 0 s / 8 s / 20 s | first, second, third line, with exact boundaries (7.999 s still first) |
| live region | the busy line has `role="status"` and `aria-live="polite"` |
| result at 10 s | review shown; busy text never changes again; no timers |
| Cancel at 12 s | "Stopped…" shown; no later update; no timers |
| destroy during busy | `vi.getTimerCount() === 0`; no later update |
| slow downscale | message timers run during the downscale (9 s → second line) |
| timeout | timeout line, primary "Type the words myself" button, no timers |
| real client, hung server | the timeout line at exactly 45 s |
| real client, Cancel at 30 s | "Stopped…", never the timeout line |

The shared `flush()` helper in this test file used `runOnlyPendingTimersAsync`,
which would now run the busy timers early. It now uses
`advanceTimersByTimeAsync(0)`: it lets promises settle and does not move the
clock.

## Files changed

- `.kiro/specs/snap-slow-read/bugfix.md` — this document
- `web/src/lib/clock.ts` — new: `Clock`, `defaultClock`
- `web/src/lib/snap-messages.ts` — three new strings, two constants, `timeout` case
- `web/src/lib/api-client.ts` — `'timeout'` status, `clock` / `deadlineMs`, deadline in `uploadList`
- `web/src/screens/SnapListScreen.ts` — busy timers, `clock` dependency, manual entry on timeout
- `web/src/lib/api-client.test.ts` — deadline tests and property
- `web/src/lib/snap-messages.test.ts` — new
- `web/src/screens/SnapListScreen.test.ts` — busy and timeout tests; `flush()` no longer moves the clock
- `docs/KIRO-LOG.md` — entry for this spec
