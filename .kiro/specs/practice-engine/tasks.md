# Tasks: practice-engine

Complete in order; later tasks depend on earlier ones. Each task names its tests. Property IDs (`P1`…`P14`) are in `design.md` section 8. Requirement refs are `PRAC-n.m`.

The agent cannot run commands. At each **Checkpoint**, the human runs `npm run typecheck` and `npx vitest --run` and sends back any failures.

Rules for every task: TypeScript strict, no `any`, named exports only, `kebab-case.ts` files (components `PascalCase.ts`), no test may call the network, use real timers longer than a few ms, or use `Math.random`. Never use the brand name of the 1978 talking spelling toy. Do not add runtime dependencies.

---

## Phase 0 — Housekeeping

- [x] **1. Check the test dependency**
  Confirm `fake-indexeddb` is a dev dependency at the exact version `6.2.6` (no `^` or `~`) in the package that runs the `web/` tests. If it is missing or has a range, tell the human; do not install it.
  → Refs: PRAC-7.2, PRAC-7.4.

- [x] **2. Add `lastMissedAt` to `SrsCard`**
  In `shared/types/index.ts` add the optional field `lastMissedAt?: number` with the comment from `design.md` 3.1. No other type change. `shared/logic/srs.ts` stays unchanged. Add one unit test in `shared/logic/srs.test.ts` that `scheduleCorrect` and `scheduleIncorrect` keep a given `lastMissedAt`.
  → Refs: PRAC-1.5.

---

## Phase 1 — Pure logic (in `shared/logic/`)

- [x] **3. Implement the card and session helpers**
  Create `shared/logic/practice.ts` with `PracticeOutcome`, `SrsSession`, `SessionReturn`, the constants, `newCard`, `applyOutcome`, `emptySession`, `afterPick`, `afterMiss`, `afterCorrect`, `returnGap` as in `design.md` 4.1. Do not write `chooseNextWord` yet.
  Tests `practice.test.ts`: unit tests for `newCard` defaults, `applyOutcome` (correct and missed, with and without a card), `returnGap` for pack sizes 1, 2, 3, 5, 6, 20, and the gap values for `random` at 0, 0.5 and just under 1. Properties P2, P5, P6.
  → Refs: PRAC-1.1 to 1.8, PRAC-2.2 to 2.5. Properties: P2, P5, P6.

- [x] **4. Implement `chooseNextWord`**
  In `shared/logic/practice.ts` add `chooseNextWord` with the six steps in `design.md` 4.1. `random` is read only in step 5. Duplicates in `words` are ignored; cards for words not in the pack are ignored.
  Tests in `practice.test.ts`: unit tests for each rule (a) to (d) on its own; the tie-break by pack order; empty pack; one-word pack; two-word pack never repeats; `last` not in the pack. Properties P3 and P7.
  → Refs: PRAC-3.1 to 3.7. Properties: P3, P7.

- [x] **5. Test that no word starves and a miss comes back**
  Add a small test helper in `practice.test.ts` (not exported) that simulates a child: pick, answer, update the card and session exactly as the engine will (`applyOutcome`, `afterPick`, `afterMiss`, `afterCorrect`), advance a fake clock. Use it for P1 and P4. Include the case of a pack of 2 words where one word is always missed.
  → Refs: PRAC-1.8, PRAC-2.7, PRAC-3.8. Properties: P1, P4.

- [x] **5a. Strict fairness (rework after checkpoint 7)**
  The checkpoint found that rules (a) to (d) alone starve a word (P4 failed). Add rule (0) as in `design.md` 4.1 and D13 to D15: `lastPicks` in `SrsSession`, `afterPick(s, word)`, `fairnessWindow`, `overdueWord`, and the first step of `chooseNextWord`. Rewrite P4 as an adversarial window test (exact bound K = 3n + 4), add P15, make P1 count fairness picks, restrict P7 to early sessions. The earlier seeded P4 tests stay as unit tests.
  → Refs: PRAC-2.7, PRAC-3.2, PRAC-3.8 to 3.10. Properties: P1, P4, P6, P7, P15.

- [x] **6. Implement `classifyCard`**
  Create `shared/logic/mastery.ts` with `Mastery`, the constants, and `classifyCard` as in `design.md` 4.2. Import `DAY_MS` from `srs.ts`.
  Tests `mastery.test.ts`: unit tests for each label and the boundaries (exactly 7 days, ease 2.0 and 1.99, streak 2 and 3, `intervalDays` 0, `lastMissedAt` absent / 0 / future, `undefined`). Property P8 with a reference implementation written from PRAC-4.2 to 4.5, not copied from the code.
  → Refs: PRAC-4.1 to 4.7. Properties: P8.

- [x] **7. Checkpoint: shared logic**
  Human runs `npm run typecheck` and `npx vitest --run`, sends any failures. Do not start phase 2 until this is green.

---

## Phase 2 — Storage (in `web/src/lib/`)

- [x] **8. Card store interface, sanitiser and memory store**
  Create `web/src/lib/card-store.ts` with `CardStore`, `sanitiseCard`, `createMemoryCardStore` as in `design.md` 6.1. The memory store keeps copies and returns cards sorted by word.
  Tests `card-store.test.ts`: unit tests for save/load/replace/delete; copies (changing a loaded card does not change the store); each `sanitiseCard` rule. Properties P9 and P10 (memory part), P13.
  → Refs: PRAC-5.1, 5.3, 5.5, 5.6, 5.9, 5.10. Properties: P9, P10, P13.

- [x] **9. IndexedDB store**
  Create `web/src/lib/card-store-idb.ts` with `createIdbCardStore({ factory, openTimeoutMs })` and `CardStoreUnavailable` as in `design.md` 6.2: database `spellbound` version 1, store `cards`, key path `['packId','word']`, key range `[packId,'']` to `[packId,'\uffff']`, lazy shared open, timeout, `onblocked`, `versionchange` close. Do not import `fake-indexeddb` in this file.
  Tests `card-store-idb.test.ts`: import `IDBFactory` from `fake-indexeddb` in the test file only and use a fresh factory per test. Unit tests for round trip, replace, delete, key order, invalid records dropped on load, a factory whose `open` throws, a factory whose open never answers (fake timers advance `openTimeoutMs`). Properties P9, P10, P11 (compare with the memory store).
  → Refs: PRAC-5.2, 5.4, 5.5, 5.6, 5.9, PRAC-7.2, 7.4. Properties: P9, P10, P11.

- [x] **10. Fallback store**
  Create `web/src/lib/card-store-fallback.ts` with `createFallbackCardStore(primary, memory)` as in `design.md` 6.3. After the first rejection of `primary`, use `memory` for every later call and repeat the failed call once on `memory`. A `null` primary means memory from the start. Allow one fixed `console.debug` line when it switches (no data).
  Tests `card-store-fallback.test.ts`: primary `null`; primary that rejects on the first load; on the first save; on delete; primary that works (no switch). Property P12 (store part).
  → Refs: PRAC-5.4, 5.7. Properties: P12.

- [x] **11. Checkpoint: storage**
  Human runs `npm run typecheck` and `npx vitest --run`, sends any failures.

---

## Phase 3 — Engine and wiring (in `web/`)

- [x] **12. Implement the engine**
  Create `web/src/store/practice.ts` with `createPracticeEngine` as in `design.md` 5. Read `web/src/lib/clock.ts` first and use its real `Clock` shape (timers only, so the engine also takes a `now` function). The 500 ms load limit is `loadTimeoutMs`, a `clock.setTimeout` race, so tests can drive it by hand. Never throw or reject from any method. Clear `lastPick` after a result. Keep `packSize` from the last `next` call.
  Tests `practice.test.ts` (in `web/src/store/`): with the memory store and a fake clock and a seeded random: new word then correct creates a card with interval 1; missed returns within 5 picks (pack of 6); `loadPack` fills cards; load slower than the limit gives no cards and play works; late load result ignored; stale `record` ignored after a pack change; `deletePack` of the current pack clears state; write that rejects or throws does not break `record`. Properties P12 (engine part), P14.
  → Refs: PRAC-1.1 to 1.4, 2.1 to 2.6, 5.7, 5.8, 6.3, 6.4, 6.5. Properties: P12, P14.

- [x] **13. Wire `main.ts`**
  In `web/src/main.ts`: build the stores (IndexedDB inside try/catch → fallback → memory, in `card-store-default.ts`), build the engine with `defaultClock`, `Date.now` and `Math.random`, replace the `recordSrs` stub with `practice.record`, and wrap the custom pack store (`withCardCleanup` in `custom-pack-cleanup.ts`) so `remove` also calls `practice.deletePack(id)`. Pass the engine to `ToyScreen`. Do not change what the pack store does on its own.
  Tests: `custom-pack-cleanup.test.ts` (removing a pack calls `deletePack` on a fake cleaner; the default card store works with no factory, a throwing factory and a factory that fails to open). Free of IndexedDB. `main.ts` itself is a composition root with no existing test.
  → Refs: PRAC-6.1, 6.4, PRAC-8.2.

- [x] **14. Wire `ToyScreen`**
  In `web/src/screens/ToyScreen.ts`: add the engine to the deps; on start and on pack change `await engine.loadPack(pack.id)` before the first pick; replace `pickNextWord` with `engine.next`, mapping the word back to its `WordEntry` (fall back to the first entry if not found); delete `pickNextWord` and any unused import. Keep the empty-pack behaviour as it is today.
  Tests: update the existing `ToyScreen` tests that relied on the random pick to use a fake engine; add one test that a pack change calls `loadPack` before the first `next`, and one that a `null` from `next` does not throw.
  → Refs: PRAC-6.2, 6.3, PRAC-3.7.

- [x] **15. Checkpoint: whole feature**
  Human runs `npm run typecheck` and `npx vitest --run`, sends any failures. Then plays by hand in a browser: miss a word and see it return within 5 words; reload and see that earlier-day cards are still there in DevTools → Application → IndexedDB → `spellbound` → `cards`; open in a private window and see that play still works; delete a custom pack and see its cards go.
  → Refs: PRAC-2.7, 5.2, 5.4, 6.4.

---

## Phase 4 — Close out

- [x] **16. Check the privacy and trademark rules**
  Search the new files for: `fetch`, `XMLHttpRequest`, `sendBeacon`, `localStorage`, `Math.random` inside `shared/` (should be none), the brand name of the 1978 talking spelling toy (should be none), `fake-indexeddb` outside `*.test.ts` (should be none). Report findings to the human.
  → Refs: PRAC-8.1 to 8.3, PRAC-7.4, PRAC-3.1.

- [x] **17. Note for the parent view spec**
  Add one line to the parent view spec's notes (when it exists), or to `docs/` design notes, saying that progress labels come from `classifyCard` and cards from `CardStore.loadPack`. Do not touch `docs/KIRO-LOG.md`.
  Done in `design.md` section 11 ("Note for the parent view spec"), because that spec does not exist yet.
  → Refs: PRAC-4.7, PRAC-9.1.
