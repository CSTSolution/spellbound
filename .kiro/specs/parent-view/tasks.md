# Tasks: parent-view

Complete in order; later tasks depend on earlier ones. Each task names its tests. Property IDs (`PV-P1`…`PV-P12`) are in `design.md` section 8. Requirement refs are `PV-n.m`.

The agent cannot run commands. At each **Checkpoint**, the human runs `npm run typecheck` and `npx vitest --run` and sends back any failures.

Rules for every task: TypeScript strict, no `any`, named exports only, `kebab-case.ts` files (components `PascalCase.ts`), no test may call the network, use real timers longer than a few ms, or use `Math.random`. Text from storage is written with `setText` / `textEl` only (no `innerHTML`). Never use the brand name of the 1978 talking spelling toy. Do not add runtime dependencies. Do not touch `server/`, `.env` files, or `docs/KIRO-LOG.md`.

---

## Phase 0 — Read first

- [x] **1. Read the code this spec touches**
  Read `web/src/lib/clock.ts` (the real `Clock` shape), `web/src/lib/dom-text.ts`, `web/src/lib/custom-packs.ts` (`list`, `subscribe`), `web/src/lib/packs.ts` (`listPacks`, `WordPack` fields for title and words), `web/src/screens/ParentScreen.ts` and its test, the stylesheet that holds `.pack-list`, and `web/src/main.ts` around `createPracticeEngine` and `mountParentScreen`. If a real shape differs from `design.md` 5 or 6 (field names, `subscribe` signature), follow the code and tell the human what changed.
  → Refs: PV-1.2, PV-6.2.

---

## Phase 1 — Pure logic (in `shared/`)

- [x] **2. Add `lastSeenAt` and set it in `applyOutcome`**
  In `shared/types/index.ts` add `lastSeenAt?: number` with the comment from `design.md` 3.1. In `shared/logic/practice.ts`, make `applyOutcome` set `lastSeenAt: now` for both outcomes (`design.md` 4.3). `newCard` does not set it.
  Tests in `practice.test.ts`: unit tests for both outcomes, with and without a card, with an older card that has no `lastSeenAt`; property PV-P7. Update existing tests that compare whole cards with `toEqual` (they now see `lastSeenAt`).
  → Refs: PV-4.1, PV-4.4. Properties: PV-P7.

- [x] **3. Round `easeFactor` in `srs.ts`**
  In `shared/logic/srs.ts` add and export `roundEase` and use it, then clamp, in `scheduleCorrect` and `scheduleIncorrect` (`design.md` 4.1). Change nothing else in the file.
  Tests in `srs.test.ts`: unit tests for the examples (two misses from 2.5 give exactly 2.1; 1.9 + one correct gives exactly 2.0; bounds 1.3 and 2.5; `lastSeenAt` and `lastMissedAt` are kept). Property PV-P5 (reference in whole hundredths). Update existing `srs` and `practice` property tests that used exact float values or `toBeCloseTo`; keep what they check.
  → Refs: PV-8.1, PV-8.2, PV-8.4, PV-8.5. Properties: PV-P5.

- [x] **4. Make the mastery cutoff safe**
  In `shared/logic/mastery.ts` import `roundEase` from `srs.js` and compare `roundEase(card.easeFactor) < TRICKY_EASE`. Change nothing else.
  Tests in `mastery.test.ts`: add the boundary examples (1.9999999999999998 not tricky, 2.0999999999999996 not tricky, 1.99 tricky, 2.0 not tricky). Property PV-P6. The existing P8 reference stays valid: inputs there have at most 2 decimals; if a generator makes noisy floats, round in the reference the same way the spec says.
  → Refs: PV-8.3, PV-8.4. Properties: PV-P6.

- [x] **5. Let `sanitiseCard` keep `lastSeenAt`**
  In `web/src/lib/card-store.ts` add `lastSeenAt` to the allow-list with the same rule as `lastMissedAt`: if present it must be a finite number ≥ 0, otherwise the record is dropped. Do not round `easeFactor` here (`design.md` D5).
  Tests in `card-store.test.ts`: valid, absent and invalid `lastSeenAt`; unknown fields still dropped; round trip in the memory store. Property PV-P12. If the IndexedDB tests build cards with a generator, extend it with an optional `lastSeenAt`.
  → Refs: PV-9.1. Properties: PV-P12.

- [x] **6. Implement `summarisePack`**
  Create `shared/logic/pack-summary.ts` with `TRICKY_LIST_MAX`, `WEEK_DAYS`, `MasteryCounts`, `PackSummary` and `summarisePack` as in `design.md` 3.1 and 4.4. Import `classifyCard` from `mastery.js` and `DAY_MS` from `srs.js`. Pure: no I/O, no clock reads, no `Math.random`, no change to the arguments.
  Tests `pack-summary.test.ts`: unit tests (empty pack; no cards; one word of each label; duplicates in `words`; foreign cards; two cards for one word; 10 and 12 tricky words; ties by pack order; tricky with no `lastMissedAt` last; week boundaries from PV-P4). Properties PV-P1, PV-P2, PV-P3, PV-P4, PV-P9. Write the references in the tests from the requirements, not copied from the code.
  → Refs: PV-2.2, PV-2.3, PV-3.1 to 3.3, PV-4.2, PV-4.3, PV-5.1 to 5.4. Properties: PV-P1, PV-P2, PV-P3, PV-P4, PV-P9.

- [x] **7. Store test for Reset (logic part)**
  Add PV-P8 to `web/src/lib/card-store.test.ts` (or a new `card-store-reset.test.ts` next to it): memory store, random cards over 1 to 4 packs, reset one pack, `summarisePack` shows everything as "new" for it, other packs unchanged.
  → Refs: PV-7.3 to 7.5. Properties: PV-P8.

- [x] **8. Checkpoint: shared logic**
  Human runs `npm run typecheck` and `npx vitest --run`, sends any failures. Do not start phase 2 until this is green.

---

## Phase 2 — Screen (in `web/`)

- [x] **9. Implement the section**
  Create `web/src/screens/ProgressSection.ts` with `PROGRESS_MSG`, `PROGRESS_LOAD_TIMEOUT_MS` (2000), the text helpers (`countText`, `moreText`, `weekText`, `resetConfirmText`), `ProgressSectionDeps` and `mountProgressSection` as in `design.md` 5. Use the real `Clock` shape from task 1. Use the token rule (D13) for every async result; do not read `Date.now()`; the section only reads, except Reset (D11). Bars are `aria-hidden` with `style.width` in percent from numbers; no transitions. No `innerHTML`. Keep the Reset button element across renders so focus stays (5.5).
  Tests `ProgressSection.test.ts` (fake store with controllable promises, fake clock, fixed `now`, `confirm` stub): the unit tests listed at the end of `design.md` section 8; properties PV-P10 and PV-P11. Check that every interactive element has the classes that give it 44 px (`big-btn`, select class) — the real size is checked by hand in task 12.
  → Refs: PV-1 to PV-7, PV-10.5, PV-10.6. Properties: PV-P10, PV-P11.

- [x] **10. Mount the section in `ParentScreen`**
  In `web/src/screens/ParentScreen.ts` add the required `progress: ProgressSectionDeps` to `ParentScreenDeps`; mount the section in `showHome()` between the actions and the lists inside a try/catch (`design.md` 6); tear it down in `showSnap()` and in the returned teardown. Do not change the gate, Snap, Delete or the lists.
  Tests in the `ParentScreen` test file: update the helper that builds the deps with a fake `progress`; add: the section is shown in the area; a section whose load never answers does not stop "Snap a list", Delete or "Back to the toy"; a throwing `mountProgressSection` shows the message and the rest still works; after Snap and back, the section loads again; leaving the area tears it down (a late load changes nothing).
  → Refs: PV-1.1, PV-6.1, PV-6.5, PV-9.6.
  **Note (grown-ups-gate bugfix):** the gate now guards the whole area, so the section is mounted only after the gate is passed. Tests pass the gate first.

- [x] **11. Wire `main.ts` and the styles**
  In `web/src/main.ts` create `const cardStore = createDefaultCardStore()` once, give it to `createPracticeEngine({ store: cardStore, … })`, and pass the `progress` deps from `design.md` 6 where `mountParentScreen` is called (`customPacks` is the wrapped store; `lastPackId: () => currentPackId`). In the stylesheet add the rules from `design.md` section 7. No `font-family`, no `transition`, no `animation` in the new rules. `main.ts` is a composition root with no test.
  → Refs: PV-6.2, PV-9.4, PV-10.1 to 10.4.

- [x] **12. Checkpoint: whole feature**
  Human runs `npm run typecheck` and `npx vitest --run`, sends any failures. Then checks by hand in a browser:
  - play a few words in Level 1 (miss one on purpose), open the grown-ups area: Progress shows Level 1 first; numbers add up; the missed word is listed under "Words to practise"; "Practised this week" counts the words played;
  - choose another pack and a custom pack: the numbers change; titles match the toy's picker;
  - Reset progress: Cancel changes nothing; OK shows all "Not tried yet" and "Progress was reset."; go back to the toy: the words come in pack order again;
  - in a private window (no IndexedDB) the same steps still work;
  - width 320 px (DevTools): no sideways scrolling, chooser and Reset at least 44 px high, focus ring visible, keyboard only works (Tab, arrow keys in the chooser, Enter);
  - switch on the dyslexia font and reduced motion: the section follows the font and nothing moves;
  - a screen reader reads each count as text (for example "Still tricky: 2 of 10") and the loading and reset messages.
  → Refs: PV-2, PV-3, PV-4, PV-6, PV-7, PV-10.

---

## Phase 3 — Close out

- [x] **13. Check the privacy and trademark rules**
  Search the new and changed files for: `fetch`, `XMLHttpRequest`, `sendBeacon`, `localStorage`, `innerHTML`, `insertAdjacentHTML`, `Math.random` and `Date.now` inside `shared/` (should be none), `transition`/`animation` in the new CSS (should be none), `font-family` in the new CSS (should be none), the brand name of the 1978 talking spelling toy (should be none), and the words "failed", "wrong", "bad", "weak" in the section's texts (should be none). Report findings to the human.
  → Refs: PV-2.6, PV-9.2 to 9.5, PV-10.3, PV-10.4.

- [x] **14. Update the practice-engine notes**
  In `.kiro/specs/practice-engine/design.md` section 11, mark open question 3 and the note for the parent view spec as done by `parent-view`, and add one line that `srs.ts` now rounds `easeFactor` (replaces D1 for that line). Do not touch `docs/KIRO-LOG.md`.
  → Refs: PV-8.5, PRAC-9.1.
