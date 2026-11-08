# Design: parent-view

Refs use `PV-n.m` from `requirements.md`. Property IDs (`PV-P1`…`PV-P12`) are the properties the fast-check tests must implement (section 8). Practice-engine refs use `PRAC-n.m`.

## 1. Overview

```
 shared/ (pure)                                  web/
 ──────────────────────────         ┌────────────────────────────────────────────────┐
 types: SrsCard.lastSeenAt?         │ main.ts ── cardStore (one instance) ──┬─► practice engine
 logic/srs.ts   roundEase()         │                                       │
 logic/practice.ts applyOutcome     │ screens/ParentScreen.ts               │
   (sets lastSeenAt)                │   ├─ Snap a list / Your lists (as now)│
 logic/mastery.ts classifyCard      │   └─ mountProgressSection(...) ◄──────┘ (read, reset)
 logic/pack-summary.ts              │        screens/ProgressSection.ts
   summarisePack(words,cards,now)──►│        renders PackSummary with setText only
                                    └────────────────────────────────────────────────┘
```

Import rule (tech.md): `web/` imports `shared/`; `shared/` imports nothing from `web/` or `server/`. `server/` is not touched. No new storage, no network.

## 2. Decisions

| # | Decision | Why |
|---|----------|-----|
| D1 | One new pure file, `shared/logic/pack-summary.ts`, holds `summarisePack`. The screen only displays its result. | Counting, ordering and the 7-day rule are testable with fast-check; the DOM is not (PV-5.2). |
| D2 | `lastSeenAt?: number` is a new optional `SrsCard` field. `applyOutcome` sets it after the scheduling call; `scheduleCorrect`/`scheduleIncorrect` only keep it (they spread the card). | `dueAt` and `streak` cannot say "answered this week". Optional, so old cards and old tests compile. Absent means not seen this week (PV-4.3). |
| D3 | Rounding: `roundEase(x) = Math.round(x * 100) / 100`, exported from `srs.ts` and used by `scheduleCorrect`, `scheduleIncorrect` and `classifyCard`. After rounding, the value is clamped to [MIN_EASE, MAX_EASE]. | The checkpoint found 2.0999… after two misses. `Math.round(k)/100` for an integer k gives the nearest double to k/100, so the stored value is the same number a person would write. The bounds are themselves 2-decimal numbers, so clamping never changes a rounded in-range value. |
| D4 | `classifyCard` rounds the stored ease before comparing with 2.0: `roundEase(card.easeFactor) < TRICKY_EASE`. | Cards written before the fix may hold 1.9999999999999998 or 2.0999999999999996. They must not flip label because of float noise. Rounding is idempotent, so new cards are unaffected. No migration of stored data (PV-12.2). |
| D5 | `sanitiseCard` is not changed to round `easeFactor`. It only gains the `lastSeenAt` rule. | Keeps the PRAC-5.9 contract and its tests (a valid card returns an equal card). D4 already makes the cutoff safe. |
| D6 | The week rule uses a strict less-than: `now - lastSeenAt < 7 * DAY_MS`, and `lastSeenAt <= now`. | Same style as the tricky window (exactly 7 days is not recent). A time in the future (clock set back) is not counted, so it can never inflate the number. |
| D7 | Tricky list order: `lastMissedAt` descending (absent = 0), ties by pack order. Tricky by ease alone (no recent miss) sorts last. | "Most recently missed first" (brief). A stable, total order makes the property exact. |
| D8 | Duplicates: distinct words by exact string, in the order of first appearance. For several cards with the same word the last one wins. | The store keeps one card per key, so duplicates only occur in direct calls; a fixed rule keeps the function total (PV-5.3). |
| D9 | The section is its own component, `web/src/screens/ProgressSection.ts`, mounted by `ParentScreen` into a container. It returns a teardown. | `ParentScreen` stays small; the section is testable without the Snap flow; tearing it down on leave cancels its loads (PV-6.6). |
| D10 | The section gets its dependencies as arguments: the `CardStore`, `listPacks`-style pack list, last-used pack id, `now`, `clock`, the engine's `deletePack`, `confirm`. | No globals; tests pass fakes (PV-11.2). |
| D11 | Reset calls `deletePack` on the engine first (sync, clears the engine's cards and session, swallows errors), then awaits `store.deletePack(id)` itself. | The engine's `deletePack` swallows errors (PRAC-6.4), so it cannot tell the screen that saving failed. Calling the store directly gives a result; calling the engine makes the toy forget at once. Both are idempotent, so the double delete is harmless. |
| D12 | The load limit is 2 000 ms (`PROGRESS_LOAD_TIMEOUT_MS`), by a race with `clock.setTimeout`. | The toy waits 500 ms because a child is waiting. A parent can wait a little longer, and a fallback store may need its 500 ms open attempt first. |
| D13 | A `token` number guards every async result: `token++` on each pack change, each reload, each reset and teardown. A result is applied only if its token is still current. | One simple rule for PV-6.6 and PV-7.8. The same idea as the engine's `loadToken` (PRAC-6.5, D8). |
| D14 | The bars are `aria-hidden` `<div>`s with an inline `style.width` in percent. No transition. | The text already carries the number (PV-2.4). `style.width` is set from numbers computed by the code, never from storage text. |
| D15 | The pack the toy last used is `currentPackId` in `main.ts` (a module variable). It is passed as a function `() => string`. No new storage. | "Last used" in this page load is enough (PV-1.3), and it adds nothing to `localStorage`. |
| D16 | The card store instance is created once in `main.ts` (`const cardStore = createDefaultCardStore()`) and given to both the engine and the section. | PRAC design section 11: memory-fallback cards must be visible (PV-6.2). Today the call is inline in `createPracticeEngine`; it moves out. |
| D17 | The labels are fixed strings (`MASTERY_LABEL`) in the section, keyed by `Mastery`. | The labels are parent words, not engine words ("Still tricky", "Not tried yet"). |

## 3. Data model

### 3.1 Types

In `shared/types/index.ts` (the only change to existing types):

```ts
export type SrsCard = {
  // …existing fields…
  lastMissedAt?: number;
  /** Unix ms of the last answer (correct or missed). Absent = unknown (older card). */
  lastSeenAt?: number;
};
```

In `shared/logic/pack-summary.ts`:

```ts
import type { Mastery } from './mastery.js';

export const TRICKY_LIST_MAX = 10;
export const WEEK_DAYS = 7;

export type MasteryCounts = Readonly<Record<Mastery, number>>;

export type PackSummary = {
  /** Number of different words in the pack. */
  readonly total: number;
  /** Words per label. The four numbers add up to `total`. */
  readonly counts: MasteryCounts;
  /** Tricky words, most recently missed first, at most TRICKY_LIST_MAX. */
  readonly tricky: readonly string[];
  /** Tricky words not shown: counts.tricky - tricky.length. */
  readonly trickyMore: number;
  /** Different words answered in the last 7 days. */
  readonly practisedThisWeek: number;
};
```

In `shared/logic/srs.ts`: `export function roundEase(x: number): number`.

### 3.2 Stored record

An `SrsCard` as in PRAC design 3.2, plus `lastSeenAt` when set. Nothing else. The section never writes a card; it only deletes a whole pack on Reset.

### 3.3 Display labels

| `Mastery` | Shown as |
|-----------|----------|
| `mastered` | Mastered |
| `learning` | Learning |
| `tricky` | Still tricky |
| `new` | Not tried yet |

Row order on screen: Mastered, Learning, Still tricky, Not tried yet.

## 4. Pure logic

### 4.1 `roundEase` and the schedulers (`shared/logic/srs.ts`)

```ts
export function roundEase(x: number): number {
  return Math.round(x * 100) / 100;
}
// scheduleCorrect:   easeFactor = clamp(roundEase(card.easeFactor + 0.1))
// scheduleIncorrect: easeFactor = clamp(roundEase(card.easeFactor - 0.2))
// clamp(v) = min(MAX_EASE, max(MIN_EASE, v))
```

`intervalDays` for a correct answer still uses the card's current ease (`round(intervalDays × easeFactor)`), as before. A card read from older storage with 2.0999999999999996 gives the same interval as 2.1 for all practical interval values, and the next update rounds it.

Why the fix is exact: all steps are +0.1 and −0.2 on numbers that are multiples of 0.01, with bounds 1.3 and 2.5. In whole hundredths the ease walks `e ← min(250, e + 10)` or `e ← max(130, e − 20)`. After rounding, `easeFactor === e / 100` for the reference `e` at every step (PV-P5).

### 4.2 `classifyCard` change (`shared/logic/mastery.ts`)

One line changes: `card.easeFactor < TRICKY_EASE` becomes `roundEase(card.easeFactor) < TRICKY_EASE`. The order of the checks and every other rule stay as in practice-engine design 4.2. A `NaN` ease (cannot come from `sanitiseCard`) rounds to `NaN`, and `NaN < 2.0` is false, so the function stays total.

### 4.3 `applyOutcome` change (`shared/logic/practice.ts`)

```ts
// correct → { ...scheduleCorrect(base, now), lastSeenAt: now }
// missed  → { ...scheduleIncorrect(base, now), lastMissedAt: now, lastSeenAt: now }
```

### 4.4 `summarisePack` (`shared/logic/pack-summary.ts`)

```ts
export function summarisePack(
  words: readonly string[],
  cards: readonly SrsCard[],
  now: number,
): PackSummary
```

Steps:

1. `pool` = `words` without duplicates, in order of first appearance. `total = pool.length`.
2. `byWord` = a `Map<string, SrsCard>` filled from `cards` in order (later cards replace earlier ones). Only `pool` words are looked up, so cards for other words are ignored.
3. For each `word` of `pool`, in pack order: `label = classifyCard(byWord.get(word), now)`; add 1 to `counts[label]`. If `label === 'tricky'`, keep `{ word, missed: card.lastMissedAt ?? 0, index }`. If the card has `lastSeenAt` that is a finite number with `lastSeenAt <= now` and `now - lastSeenAt < WEEK_DAYS * DAY_MS`, add 1 to `practisedThisWeek`.
4. Sort the tricky entries by `missed` descending, then `index` ascending. `tricky` = the first `TRICKY_LIST_MAX` words. `trickyMore = counts.tricky - tricky.length`.

`missed` that is not a finite number is treated as 0. The function copies what it needs and does not change its arguments. The result is a fresh object; mutating it cannot change the inputs.

## 5. The section (`web/src/screens/ProgressSection.ts`)

```ts
export type ProgressSectionDeps = {
  /** One store instance, shared with the practice engine. */
  cards: Pick<CardStore, 'loadPack' | 'deletePack'>;
  /** Built-in packs, then custom packs, as the toy's picker lists them. */
  listPacks: () => readonly WordPack[];
  /** Called when the custom packs change (add/delete). Returns an unsubscribe. */
  subscribePacks: (listener: () => void) => () => void;
  /** The pack the toy used last in this page load. */
  lastPackId: () => string;
  now: () => number;
  clock: Clock;                              // existing web/src/lib/clock.ts (timers)
  /** Tell the engine to forget a pack (PRAC engine deletePack). Never throws. */
  forgetPack: (packId: string) => void;
  confirm?: (message: string) => boolean;    // default window.confirm
  loadTimeoutMs?: number;                    // default PROGRESS_LOAD_TIMEOUT_MS (2000)
};

export function mountProgressSection(container: HTMLElement, deps: ProgressSectionDeps): () => void
```

### 5.1 Messages

```ts
export const PROGRESS_MSG = {
  title: 'Progress',
  stays: 'Progress stays on this device.',
  chooser: 'Word list',
  loading: 'Looking at progress…',
  unavailable: 'Progress is not available on this device right now.',
  noWords: 'This list has no words yet.',
  practiseTitle: 'Words to practise',
  noTricky: 'No tricky words right now.',
  weekTitle: 'Practised this week',
  reset: 'Reset progress',
  resetDone: 'Progress was reset.',
  resetNotSaved: 'Reset for now, but this device could not save the change.',
} as const;
```

Helpers (pure, exported for tests): `moreText(n)` → "and 3 more"; `countText(label, n, total)` → "Still tricky: 2 of 10"; `weekText(n, total)` → "3 of 10 words" (and "1 of 1 word"); `resetConfirmText(title)` → `Start "<title>" again? The toy will forget which words were easy or hard in this list. Your list stays.` The confirmation message contains the pack title, which is text, passed to `confirm` (not HTML).

### 5.2 Structure

```
<section class="progress">                      (container child)
  <h2>Progress</h2>
  <p>Progress stays on this device.</p>
  <label for="progress-pack" class="field-label">Word list</label>
  <select id="progress-pack" class="pack-picker__select progress__select">… <option value=id>packLabel(pack)</option> …</select>
  <p role="status" aria-live="polite" class="status-line"></p>   ← loading / unavailable / reset messages
  <div class="progress__body">                                    ← replaced on each render
    <h3>How it is going</h3>
    <ul class="progress__rows">
      <li class="progress__row">
        <span class="progress__label">Still tricky: 2 of 10</span>
        <span class="progress__bar" aria-hidden="true"><span class="progress__fill" style="width:20%"></span></span>
      </li> ×4
    </ul>
    <h3>Words to practise</h3>
    <ul class="progress__words"><li>word</li>… <li>and 3 more</li></ul>   or <p>No tricky words right now.</p>
    <h3>Practised this week</h3>
    <p>3 of 10 words</p>
    <button type="button" class="big-btn">Reset progress</button>
  </div>
</section>
```

All titles and words are placed with `setText`/`textEl` (no `innerHTML`, no `insertAdjacentHTML`). The `id` of the select is a fixed string. Option `value` is set as a property (`option.value = pack.id`), never as markup.

Code check (task 1): the toy's picker (`PackPicker.ts`) writes `packLabel(pack)` (the title, plus the text marker "(my list)" for custom packs) in two `optgroup`s. The section uses the same `packLabel` text so titles match (PV-1.2), in one flat list in the same order; the marker keeps custom lists apart without colour. Form controls do not inherit the page font, so the select reuses the existing `pack-picker__select` class: it already has the UI font and the dyslexia-font override in `parent.css`. The label reuses `field-label` (`pack-picker__label` is white, for the dark toy bar).

### 5.3 State and flow

State: `selectedId: string`, `token: number`, `torn: boolean`, `summary: PackSummary | null`.

- `defaultId()`: `lastPackId()` if it is in `listPacks()`; else `'level-1'` if present; else the first pack's id; else `null` (no packs: show `unavailable`).
- `show(id)` (called at mount and when the chooser changes): `selectedId = id`; `const my = ++token`; clear the body; status = `loading`; `load(my, id)`.
- `load(my, id)`: `words` = the pack's `word` strings from `listPacks()`. Race `deps.cards.loadPack(id)` against `clock.setTimeout(loadTimeoutMs)`. Always clear the timer. Wrap in try/catch. If `my !== token || torn`, return without touching the screen (PV-6.6). On success: `summary = summarisePack(words, cards, deps.now())`; render. On failure or timeout: body empty, status = `unavailable`.
- Render shows the rows, the list, the week line and the Reset button (PV-2, PV-3, PV-4, PV-7.1). Status is cleared (or set to a reset message, see below).
- `reset()`: `ok = confirm(resetConfirmText(title))`; if not, return. `const id = selectedId; const my = ++token;` (a new token also cancels the load that may be running). Call `forgetPack(id)` inside try/catch. Then `try { await cards.deletePack(id); saved = true } catch { saved = false }`. If `my !== token || torn`, stop (PV-7.8). If `saved`: status = `resetDone`, then `load` the pack again with `token` kept (its result is fresh), so every word shows as "Not tried yet". If not saved: render `summarisePack(words, [], now)` (all "Not tried yet") and status = `resetNotSaved`. Focus stays on the Reset button; the button is re-used or focus is restored to the new one by id (see 5.5).
- Packs changed (`subscribePacks`): rebuild the options. If `selectedId` still exists, keep it and do nothing else; if it is gone, `show(defaultId())`.
- Teardown: `torn = true`; `token++`; unsubscribe; remove the section. A pending load or delete still completes in the store; its result is dropped.

`reset` and `load` never throw out of the event handler. While a reset is running the Reset button gets `aria-disabled="true"` (not the `disabled` property, which would drop keyboard focus) and further clicks are ignored, so two clicks cannot start two resets.

### 5.4 Status region

One `<p role="status" aria-live="polite">`. Messages replace each other: loading → (nothing | unavailable) ; reset → resetDone | resetNotSaved. A new `show` clears the old message. The region exists from mount, empty, so screen readers announce later changes.

### 5.5 Focus

After Reset, the body is re-rendered. To keep focus (PV-10.6) the render step reuses the same Reset button element across renders (created once, inserted into the body each time, `focus()` called if it had focus before). The simplest correct way is: create the button once at mount, keep a reference, and on each render append that same node; on `unavailable` it is removed from the body.

## 6. `ParentScreen` wiring

`ParentScreenDeps` gains one required field:

```ts
progress: ProgressSectionDeps;
```

In `showHome()`, after the actions and before the lists:

```ts
const progressHost = document.createElement('div');
let progressTeardown: (() => void) | null = null;
try { progressTeardown = mountProgressSection(progressHost, deps.progress); }
catch { progressHost.replaceChildren(textEl('p', 'panel-text', PROGRESS_MSG.unavailable)); }
card.replaceChildren(heading, intro, actions, progressHost, listsTitle, list, status);
```

`showSnap()` and the teardown returned by `mountParentScreen` call `progressTeardown?.()` (like `unsubPacks`). `showHome()` runs again after Snap, so the section is mounted fresh and loads fresh (PV-6.1). The existing parent gate and `mountSnap` are not touched (PV-9.6). (Amended by the grown-ups-gate bugfix: `ParentScreen` now shows the gate first and creates this section only after it is passed, so nothing is loaded before then.) The section does not use the area's `status` line; it has its own region.

`main.ts`:

```ts
const cardStore = createDefaultCardStore();                 // moved out of createPracticeEngine
const practice = createPracticeEngine({ store: cardStore, … });
// where mountParentScreen is called:
progress: {
  cards: cardStore,
  listPacks: () => listPacks(customPacks.list()),
  subscribePacks: (l) => customPacks.subscribe(l),
  lastPackId: () => currentPackId,
  now: () => Date.now(),
  clock: defaultClock,
  forgetPack: (id) => practice.deletePack(id),
},
```

`customPacks` is the wrapped store (`withCardCleanup`), so deleting a custom list still removes its cards (PRAC-6.4) and the chooser updates through `subscribe`.

## 7. Styling and layout

Rules go in the stylesheet that holds `.pack-list` (the implementer finds it with a search). They use the existing shell classes (`panel-subtitle`, `big-btn`, `status-line`).

- `.progress select`: `min-height: 48px`, `width: 100%`, `font-size: 1rem` (16 px or more). The element carries the existing `pack-picker__select` class (UI font; dyslexia override already in `parent.css`) plus `progress__select`. Visible focus ring: the global `:focus-visible` rule in `base.css`.
- `.progress__row`: `display: grid; grid-template-columns: 1fr; gap: 4px;` so label and bar stack at 320 px; at wider widths the same layout is fine.
- `.progress__bar`: `display: block; height: 12px; border-radius: 6px;` with a border (not colour alone) and a darker track; `.progress__fill` is a block with `height: 100%`. No `transition`. Fill and track keep 3:1 contrast against each other and against the card background.
- `.progress__words li`, labels, titles: `overflow-wrap: anywhere`.
- Reset button: reuses `big-btn` (at least 48 px). `big-btn` has the shared 80 ms key-press transition; `base.css` already switches transitions off under reduced motion (OS and in-app), and the section adds none of its own.
- The new rules set no `font-family`: text inherits the page font, and the select gets the dyslexia font through the existing `pack-picker__select` rule.
- No motion rules are needed because nothing moves (PV-10.3).

## 8. Correctness properties (fast-check)

"Cards" are generated for a pack of 0 to 15 distinct words, with random `intervalDays` (0 to 400), `streak` (0 to 20), `easeFactor` (1.3 to 2.5, many values with float noise, such as `1.9999999999999998`), `lastMissedAt` (absent, 0, past, future) and `lastSeenAt` (absent, past, future, exactly 7 days ago, `NaN`). Extra cards for foreign words and duplicate cards are mixed in where noted. `now` is any integer in a wide range.

**PV-P1 — Counts add up.** For any `words`, `cards`, `now`: the four counts are integers ≥ 0, and `mastered + learning + tricky + new === total`, and `total` equals the number of distinct strings in `words`. (PV-2.2, PV-2.3)

**PV-P2 — Each word under its own label.** Build the expected counts by a reference written in the test: for each distinct word, take the last card for that word (or none), call `classifyCard`, and count. The summary's `counts` equal the reference; a pack with no cards gives `new === total`. Foreign cards and duplicate words in `words` do not change the result. (PV-2.2, PV-5.3)

**PV-P3 — Tricky list.** `tricky` contains only distinct words of the pack whose `classifyCard` is `tricky`; its length is `min(10, counts.tricky)`; it is ordered by `lastMissedAt ?? 0` descending, ties by pack order (compare with a reference sort); and `trickyMore === counts.tricky - tricky.length`, which is never negative. Fixed example: 12 tricky words give 10 listed and `trickyMore` 2; 10 give 0. (PV-3.1 to PV-3.3)

**PV-P4 — Practised this week.** `practisedThisWeek` equals the number of distinct pack words whose last card has a finite `lastSeenAt` with `lastSeenAt <= now` and `now - lastSeenAt < 7 × DAY_MS` (reference in the test). Boundaries as unit tests: exactly 7 days ago does not count; 7 days minus 1 ms counts; `now` counts; `now + 1` does not; absent and `NaN` do not. The number never exceeds `total`. (PV-4.2, PV-4.3)

**PV-P5 — Rounding, bounds, no drift.** For any sequence of 1 to 100 outcomes (`correct`/`missed`) from `newCard`, applied with `applyOutcome` at increasing times: after every step `easeFactor` is in [1.3, 2.5], `roundEase(easeFactor) === easeFactor`, `Number(easeFactor.toFixed(2)) === easeFactor`, and `easeFactor === e / 100` where `e` is a reference in whole hundredths (`min(250, e + 10)` or `max(130, e − 20)`, from 250). Example: two misses from a new card give exactly 2.1 and `classifyCard` does not call it tricky by ease; three misses give 1.9 (tricky); 1.9 then one correct gives exactly 2.0, not tricky by ease. For any finite x, `roundEase` is idempotent. (PV-8.1, PV-8.2)

**PV-P6 — Cutoff safe against noise.** For any `k` in [130, 250] and any tiny noise `d` with |d| < 1e-9 (also exactly 0), a card with `easeFactor = k / 100 + d`, a streak of 5, `intervalDays` 10, and no recent miss is `tricky` if and only if `k < 200`. Fixed examples: 1.9999999999999998 → not tricky; 2.0999999999999996 → not tricky; 1.99 → tricky; 2.0 → not tricky. (PV-8.3)

**PV-P7 — `applyOutcome` sets `lastSeenAt`.** For any card (with or without `lastSeenAt`), outcome and `now`: the result has `lastSeenAt === now`; `lastMissedAt === now` after `missed` and unchanged after `correct`; `packId` and `word` are as given. A card made by `newCard` has no `lastSeenAt`. `scheduleCorrect`/`scheduleIncorrect` alone keep a given `lastSeenAt`. (PV-4.1, PV-4.4)

**PV-P8 — Reset then summarise.** Using the memory `CardStore`: for any cards across 1 to 4 packs and one pack `P` to reset: after `deletePack(P)`, `summarisePack(words(P), await loadPack(P), now)` has `new === total`, `tricky` empty, `trickyMore` 0, `practisedThisWeek` 0; every other pack loads exactly the cards it had before (deep equal). (PV-7.3 to PV-7.5)

**PV-P9 — Order and purity.** For one card per word, any permutation of `cards` gives a deep-equal summary. The inputs (`words`, `cards`) are deep-equal to copies taken before the call. `summarisePack` never throws, including for `words` that are empty, `cards` that are empty, and weird numbers (`NaN`, `Infinity`, negative). (PV-5.3, PV-5.4)

**PV-P10 — Stale loads are discarded.** The section with a fake store whose `loadPack` results are held as controllable promises, and a fake clock. For any interleaving of: choose pack A, choose pack B, resolve/reject A's load, resolve/reject B's load, advance the clock past the limit, reset, tear down: the screen never shows the summary of a pack other than the currently chosen one; after teardown no node is changed and nothing throws; a result for an older token never replaces a newer one. (PV-6.6, PV-7.8)

**PV-P11 — Text from storage is text.** For titles and words generated by `fc.string()` and by hostile samples (`<img src=x onerror=alert(1)>`, `</select><script>`, very long strings): after render, the section contains no `img`, `script` or other element that was not created by the code, each pack's label (`packLabel`: the title, plus "(my list)" for custom packs) appears as the text of exactly one `option`, and each listed word appears as the text of one `li`. (PV-1.6, PV-3.5)

**PV-P12 — Stored card with `lastSeenAt`.** For any valid card with `lastSeenAt` (finite, ≥ 0): `sanitiseCard` returns an equal card and a save/load round trip in the memory store keeps it. For `lastSeenAt` that is negative, `NaN`, `Infinity`, or a string: `sanitiseCard` returns `null`. Unknown extra fields are still dropped. (PV-9.1)

Unit tests for the section (with fakes): default pack choice (last used; unknown → Level 1; neither → first), the same titles and order as the toy's picker, loading message then numbers, unavailable message for reject, throw and timeout (and the rest of the area works), no write during load, Reset with "cancel" changes nothing, Reset with "ok" calls `forgetPack` and `deletePack` once each and then shows all "Not tried yet", a rejecting `deletePack` shows the kind message, custom pack deleted while chosen switches to the default.

## 9. Error handling

| Situation | Behaviour | Ref |
|-----------|-----------|-----|
| `loadPack` rejects or throws | "Progress is not available on this device right now." in the status region; no numbers, no Reset | PV-6.4 |
| `loadPack` takes over 2 s | Same message; a later result is ignored | PV-6.4, PV-6.6 |
| `mountProgressSection` throws | The area shows the same message in the section's place; the rest of the area is built | PV-6.5 |
| No packs at all (cannot happen: built-ins exist) | Same message | PV-6.4 |
| Chosen pack deleted while shown | Switch to the default pack and load it | PV-1.5 |
| `confirm` returns false | Nothing changes | PV-7.2 |
| `forgetPack` throws | Swallowed; the store delete still runs | D11 |
| `store.deletePack` rejects or throws | All words shown as "Not tried yet" for now, with the kind message | PV-7.6 |
| Pack changes or screen left during load or reset | The result is dropped; the delete itself still completes in the store | PV-6.6, PV-7.8 |
| Card with a bad `lastSeenAt` in storage | Dropped by `sanitiseCard` when loaded | PV-9.1 |
| `lastSeenAt` in the future | Not counted this week | PV-4.3 |
| Old card with ease noise (1.9999999999999998) | Treated as 2.0 | PV-8.3 |

No technical terms (IndexedDB, error, failed) are shown to the parent. No error text is logged with card or word data. A fixed `console.debug` line is not needed here.

## 10. Privacy and safety check

- Stored fields: the practice-engine fields plus `lastSeenAt`, a time. No names, no free text, no child answers, no device id.
- The section has no `fetch`, `XMLHttpRequest`, `sendBeacon`, or `localStorage` use. Nothing is added to a URL.
- Pack titles and words reach the DOM only through `textContent` (`setText`, `textEl`); the `value` of an option is set as a property.
- Reset deletes only cards of one pack on this device; it never changes a word list.
- Words for parents and children are kind: "Still tricky", "Not tried yet".
- No new dependency; the brand name of the 1978 talking spelling toy is not used anywhere.

## 11. Open questions

1. A word answered before this feature has a card without `lastSeenAt`. "Practised this week" will under-count until each word is answered once more. This is accepted (PV-12.2); an older card cannot be dated honestly.
2. "Last used pack" is the in-memory `currentPackId`. After a page reload it is Level 1 again, even if the toy was last used on another pack, because the toy does not store its pack. Storing it would add a `localStorage` key; left for later.
3. Teachers' share links need a server store and a safe link format. A later spec.
4. A "Reset all packs" button was not asked for and is not in scope (PV-12.1).
