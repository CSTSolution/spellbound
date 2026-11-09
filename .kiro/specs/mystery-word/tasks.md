# Tasks: mystery-word

Complete in order; later tasks depend on earlier ones. Each task names its tests. Property IDs (`P1`…`P18`) are in `design.md` section 8. Requirement refs are `MYST-n.m`.

The agent cannot run commands. At each **Checkpoint**, the human runs `npm run typecheck` and `npx vitest --run` and sends back any failures.

Rules for every task: TypeScript strict, no `any`, named exports only, `kebab-case.ts` files (components `PascalCase.ts`), no test may call the network, use real timers longer than a few ms, or use `Math.random`. Audio, timers and random are injected. Never use the brand name of the 1978 talking spelling toy. Do not add runtime dependencies. Do not touch `.env` files, `.git`, `node_modules`, `server/` or `docs/KIRO-LOG.md`. No text, identifier, test name or doc of this feature may use words of death or harm (MYST-4.4); the ghost is only *appearing*.

---

## Phase 0 — Housekeeping

- [x] **1. Steering says Mystery Word is in v1**
  `.kiro/steering/product.md`: the line "Mystery Word mode (may be added in v1.1)" is removed from the non-goals, and v1 scope item 5 now lists Mystery Word. Done together with these spec files.
  → Refs: MYST-11.1.

- [x] **2. List what the change touches**
  Search the tests and sources for `'say-it'`, `SET_MODE`, `pendingMode`, `SfxName`, `SFX_RECIPES`, `createReplayButton`, `createKeypad`, `createToyShell`, `createGhostDisplay` and `mountToyScreen`. Write the file list at the top of your reply to the human. Read `web/src/screens/ToyScreen.lifecycle.test.ts` first and follow its way of counting store listeners. Change nothing yet.
  → Refs: MYST-11.4, MYST-15.2.

---

## Phase 1 — Pure logic (in `shared/`)

- [x] **3. Widen the mode type**
  In `shared/types/index.ts` add `GameMode = 'spell' | 'say-it' | 'mystery'` and use it for `RoundState.mode` and `pendingMode` (update the doc comments). In `shared/logic/round.ts`: `SET_MODE` takes `GameMode`; `START` keeps `'spell' | 'say-it'` and ignores a queued `'mystery'` (`design.md` 4.5). Nothing else in `round.ts` changes. Fix only the type errors this causes elsewhere.
  Tests in `round.test.ts`: `SET_MODE 'mystery'` idle applies at once and clears `pendingMode`; mid-round it queues; `START` with `pendingMode 'mystery'` starts with `event.mode` and never gives `mode 'mystery'`; every existing test passes unchanged. Property P17.
  → Refs: MYST-11.3, MYST-11.4. Properties: P17. *(The "mid-round it queues" test and P17's model were changed by `.kiro/specs/mode-switch-now/`: `SET_MODE` now switches at once in `listening`, `typing` and `feedback-miss`.)*

- [x] **4. Mystery helpers**
  Create `shared/logic/mystery.ts` with the types, the constants (`MAX_WRONG` 6, `REVEAL_STEP_MS` 120, `HOLD_MS` 2000), `INITIAL_MYSTERY_STATE` and the helpers in `design.md` 3.2 (`isLetter`, `toLetter` by char code, `wordLetters`, `hasGuessableLetter`, `maskOf`, `missingLetters`, `wrongLetters`, `wrongCount`, `triesLeft`, `ghostStage`, `isSolved`, `missingCells`). Do not write the reducer yet.
  Tests `mystery.test.ts`: unit tests for each helper, including `'`, `-`, mixed case, the Kelvin sign (U+212A), an accented letter, an empty string, a word with no letter. Property P1.
  → Refs: MYST-1.1, 1.4 to 1.6, MYST-4.6. Properties: P1.

- [x] **5. Reducer: start and guess**
  In `mystery.ts` add `mysteryReducer` for `START` and `GUESS` as in the table in `design.md` 3.3 (hit, finishing hit, miss, 6th miss with and without `stepMs`). Return the same state object when nothing changes. Leave `REVEAL_STEP`, `HOLD_DONE` and `AUDIO_DONE` returning "no change" for now.
  Tests: one unit test per row of the table (a three-letter word is enough); the effects of each row exactly; `START` ignored in a non-idle phase and for a word with no letter; non-finite `stepMs` becomes 0. Properties P2, P3, P4, P5, P6, P7, P8.
  → Refs: MYST-1, 2, 3, 4, 5, MYST-10.2. Properties: P2 to P8.

- [x] **6. Reducer: reveal and the end gate**
  Add `REVEAL_STEP`, `HOLD_DONE`, `AUDIO_DONE` as in the table. After the last missing cell: `speakWord` once and one `HOLD_MS` timer. Round over returns `INITIAL_MYSTERY_STATE`.
  Tests: a six-miss reveal of a five-letter word step by step with `stepMs` 120; the same with `stepMs` 0; each end order (hold first, audio first, repeats); stray events in every phase change nothing. Properties P9, P10, P11 (P7 is run again over all five events).
  → Refs: MYST-6, MYST-7. Properties: P7, P9, P10, P11.

- [x] **7. LCD view and announcements**
  Create `shared/logic/mystery-text.ts` with `viewOf` and the types in `design.md` 3.4: the fixed wording of the tables, the cell kinds, `ghostStage` and `ghostMood`. Texts are plain strings built from the state; no `Math.random`, no DOM.
  Tests `mystery-text.test.ts`: every row of both tables; a one-try-left text (`1 try left`); a word with `'` and `-`; the 20-letter word gives 20 cells; the announcement of a reveal does not change with `shown`. Properties P14, P15, P16. For P14 also run the built-in packs' words through `viewOf` and report any word that matches the pattern.
  → Refs: MYST-4.4, MYST-6.4, MYST-13.1 to 13.5. Properties: P14, P15, P16.

- [x] **8. The word bag**
  Create `shared/logic/word-bag.ts` with `createBag` and `drawWord` as in `design.md` 3.5. Fisher–Yates with the injected `random`; a value that is not a finite number in [0, 1) counts as 0; no `Math.random`.
  Tests `word-bag.test.ts`: a 3-word pack over 9 draws; the swap when a new shuffle starts with the last word (use a random source that makes this happen); one word repeats; empty gives `null` and the same bag; case duplicates become one; random values 0, just under 1, 1, NaN and -1. Properties P12, P13.
  → Refs: MYST-9. Properties: P12, P13.

- [x] **9. Checkpoint: shared logic**
  Human runs `npm run typecheck` and `npx vitest --run`, sends any failures. Do not start phase 2 until this is green.

---

## Phase 2 — Audio (in `web/src/audio/` and `web/src/lib/`)

- [x] **10. Two new sounds**
  In `web/src/audio/sfx.ts` add the recipes `sfxFound` and `sfxSpook` as in `design.md` 4.2 and the names `found` and `spook` in `SfxName` and `SFX_RECIPES`. Both are gentle (low gain, no noise, no low rumble). Do not change the other recipes. If another type lists the sound names (`SfxName` in `shared/logic/round.ts`), leave it: Mystery has its own `MysterySfx`.
  Tests in the existing sfx test file: both recipes run on the fake context without throwing, schedule at least one oscillator, and stay under 0.5 s; `engine.play('found')` is silent in quiet mode.
  → Refs: MYST-3.2, MYST-3.5, MYST-4.1.

- [x] **11. Mystery audio handlers**
  Create `web/src/lib/mystery-audio.ts` with `createMysteryAudio` as in `design.md` 4.2: `speakLetter` (`playLetter`, then `speakFallback` of the capital letter), `speakWord` (skipped when `isQuiet()`, else `speakEntry` with `isCurrent`), `hearIt` (`speakEntry`, also in quiet mode). Nothing throws.
  Tests `mystery-audio.test.ts` with a fake engine and fake speech: the letter clip plays; the fallback is used when `playLetter` returns false; the end word is not spoken in quiet mode and the promise still resolves; `hearIt` speaks in quiet mode; a custom word (no `audioUrl`) goes to `speakEntry`; a rejected or never-throwing engine call does not escape.
  → Refs: MYST-3.2, MYST-3.5, MYST-7.2, MYST-8.2, MYST-8.4.

---

## Phase 3 — Store and components (in `web/`)

- [x] **12. The Mystery store**
  Create `web/src/store/mystery.ts` with `createMysteryStore` as in `design.md` 4.1: runs the reducer, notifies on a changed state object, runs the effects, keeps timers in a set (removed when fired), `destroy()`.
  Tests `mystery.test.ts` (in `web/src/store/`), with fake handlers and a manual timer queue: effects run in order; `speakWord` resolves and dispatches `AUDIO_DONE`, also when it rejects; `isCurrent` turns false after the round ends and after `destroy()`; `destroy()` cancels every timer, clears listeners, makes a late `AUDIO_DONE` and a late timer do nothing, and is safe twice; subscribers are not called when the state object did not change.
  → Refs: MYST-7.4, MYST-15.1.

- [x] **13. Letter router**
  Create `web/src/lib/letter-input.ts` with `createLetterRouter` as in `design.md` 4.3.
  Tests `letter-input.test.ts` with fake stores. Property P18.
  → Refs: MYST-2.6. Properties: P18.

- [x] **14. Letter keys and the keypad**
  `LetterKey.ts`: add `setLetterKeyState` (`new` / `hit` / `miss`: class, `aria-disabled`, `aria-label` with the state, the mark span). The signature of `createLetterKey` does not change. `Keypad.ts`: take `mystery` and `router`, keep the map letter → key, update keys from the Mystery store, mark ⌫ and ↵ `aria-disabled` and make them do nothing while a Mystery round is active, send letters through `router.letter`, return a `Destroyable` that unsubscribes. The 7 and 6 per row layouts do not change.
  Tests `LetterKey.test.ts` and `Keypad.test.ts`: the three key states (class, `aria-disabled`, label, mark text, the key text unchanged); keys go back to `new` when a new round starts and when the phase is `idle`; both layouts with tried keys; pressing a tried key dispatches `GUESS` and plays nothing (the store ignores it); ⌫ and ↵ do nothing and have `aria-disabled` only while Mystery is active; `destroy()` removes the subscription and is safe twice.
  → Refs: MYST-2.3, MYST-2.6, MYST-12.1 to 12.4.

- [x] **15. Hear it**
  `ReplayButton.ts`: take `mystery`; label `Hear it` / `Hear the word (Space)` and visibility as in `design.md` 4.4; subscribe to both stores and unsubscribe both in `destroy()`. Behaviour in Spell and Say It does not change.
  Tests `ReplayButton.test.ts`: labels in each mode; visible only while `guessing` in Mystery; hidden when the round ended; the old label and visibility in Spell and Say It; both subscriptions removed.
  → Refs: MYST-8.1, MYST-15.2.

- [x] **16. Mode selector**
  `ModeSelector.ts`: third button `👻 Mystery` with the accessible name in `design.md` 4.4, `aria-pressed` from `pendingMode ?? mode`, click dispatches `SET_MODE 'mystery'`. Check the three buttons wrap and stay at least 44 × 44 px at 320 px (add CSS in task 18 if they do not).
  Tests `ModeSelector.test.ts`: three buttons; exactly one pressed for every `mode`/`pendingMode` combination; a click dispatches the right `SET_MODE`; `destroy()` removes listeners.
  → Refs: MYST-11.1, MYST-11.3. *(Changed by `.kiro/specs/mode-switch-now/`: a click now calls `onSelect`, and `ToyScreen` decides.)*

- [x] **17. Mystery display and ghost**
  Create `web/src/components/MysteryDisplay.ts` (`Destroyable`) as in `design.md` 4.4, painting `viewOf`. `GhostDisplay.ts`: take `mystery` and `mysteryEl`; switch the view when `mystery.phase !== 'idle'`; hide the round message, the reveal line and the attempt element in that view; set `data-view`; stage classes `ghost--stage-0` to `-6`; add the `boo` face and `ghost--cheer`; bounce only on entering `solved` and not under reduced motion; `destroy()` removes both subscriptions. The existing round view does not change.
  Tests `MysteryDisplay.test.ts` and `GhostDisplay.test.ts`: cells and classes for blank, found, fixed and shown; the hidden announcement text equals `viewOf(...).announcement`; the visible parts have `aria-hidden="true"`; a blank has no `_` in any attribute or hidden text; the stage class equals the wrong count for 0 to 6; no bounce class with reduced motion; the round view is unchanged when Mystery is idle; `destroy()` is safe twice.
  → Refs: MYST-4.2, MYST-4.3, MYST-6.4, MYST-13.1 to 13.4, MYST-14.1, MYST-14.2.

- [x] **18. Styles**
  Create `web/src/styles/mystery.css` as in `design.md` 4.6 and import it where the other style files are imported. Check that `.visually-hidden` (defined in `parent.css`) is loaded on the toy screen; if it is not, move it to `base.css` without changing it. Add CSS so the three mode buttons wrap at 320 px if task 16 found that they do not.
  No automated test (CSS). A test in `mystery.css.test.ts` may read the file text to check that `.ghost--stage-0` to `-6` exist and that no `animation` is set in this file.
  → Refs: MYST-12.4, MYST-12.5, MYST-13.6, MYST-14.1 to 14.3.

- [x] **19. Toy shell**
  `ToyShell.ts`: take `mystery` and `router`, pass them to the keypad, replay button and ghost display; call the keypad's `destroy()` too. `ToyShellHandle` keeps its shape.
  Tests `ToyShell.test.ts` (extend the existing one if there is one): everything is destroyed; the Hear it label shows when a Mystery round is started on the fake store.
  → Refs: MYST-15.2.

- [x] **20. Toy screen wiring**
  `ToyScreen.ts` as in `design.md` 4.5: `random` option (default `Math.random`), the Mystery store with `createMysteryAudio` and `setTimeout` timers, the bag from the pack's usable words, the router, the subscription that starts the next round, `startNextRound` with the Mystery branch (commit with `SET_MODE`, draw, `START` with `stepMs`), `doReplay` and the Space key for `guessing` only, Backspace and Enter doing nothing while Mystery is active, letters through the router, and the teardown additions. The Mystery branch never calls `practice.next` or `practice.record`.
  Tests `ToyScreen.mystery.test.ts` with fakes (fake practice engine with spies, fake audio, fake timers, seeded random): the first round after the splash is a Mystery round when the mode is `mystery`; the word is not spoken at the start; a hit, a miss, a repeat; a solved round says the word and starts the next one after the hold and the voice; a 6-miss round reveals and says the word; a custom word goes to `speakEntry`; `practice.next` and `practice.record` are never called and no card is saved; choosing Mystery during a Spell round applies at the next round, and choosing Spell during a Mystery round the same; Space before the end of the round says the word and changes nothing; Backspace and Enter do nothing; a pack whose words have no letter starts no round and does not throw; quiet mode skips the word at the end and still ends the round; 5 mount/unmount cycles leave the listener counts of the round, settings and Mystery stores unchanged and no timer pending; a late voice result after teardown does nothing.
  Also update the existing `ToyScreen` tests only as far as the new options need.
  → Refs: MYST-1.2, MYST-2, MYST-7, MYST-8, MYST-9.5, MYST-10, MYST-11.3, MYST-15.

- [x] **21. Checkpoint: whole feature**
  Human runs `npm run typecheck` and `npx vitest --run`, sends any failures. Do not start phase 4 until this is green.

---

## Phase 4 — Close out

- [x] **22. Play it by hand (human)**
  Run the app and check, in a browser, with Mystery chosen:
  1. A round starts with blanks and no voice. The ghost is faint. Letters in the word appear everywhere and the toy says the letter.
  2. Six misses bring the ghost to full, one step each; the wrong letters are listed; `TRIES LEFT` counts down. Then the missing cells appear one by one, the toy says the word, and the next word starts. A word found early cheers and says the word.
  3. A tried key shows its mark and pattern, can still be focused with Tab, and does nothing when pressed. Backspace and Enter do nothing, on the keypad and on the keyboard.
  4. Hear it says the word at any time and costs nothing. Space does the same.
  5. At 320 px wide (browser device mode) the keypad has 6 keys per row and every key is at least 44 × 44 px; a 20-letter custom word wraps in the LCD; there is no sideways scroll on the LCD or the page.
  6. Reduced motion (in-app switch): the ghost changes in steps with no fade, the reveal is instant. Quiet mode: no effect sounds, the end word is not spoken by itself, Hear it still speaks. Dyslexia font: the Hear it label and the Mystery button change; the LCD does not.
  7. With a screen reader or the browser's accessibility tree: the strip announces found letters, tries left and the result; blanks are read as "blank".
  8. Check the contrast of the key label in the three key states with a contrast tool (at least 4.5:1).
  9. The parent view shows the same numbers before and after several Mystery rounds, and DevTools → Application → IndexedDB → `spellbound` → `cards` is unchanged.
  10. Change pack and come back from the grown-ups area in the middle of a round: no sound or timer from the old screen.
  → Refs: MYST-4.3, MYST-6, MYST-8, MYST-10.1, MYST-12.4, MYST-12.5, MYST-13, MYST-14, MYST-15.3.

- [x] **23. Check the safety and trademark rules**
  Search the new and changed files of this feature for: `fetch`, `XMLHttpRequest`, `sendBeacon`, `localStorage`, `indexedDB`, `practice` (in `mystery*`, `word-bag*`, `letter-input*`), `Math.random` inside `shared/` (should be none), `srs` in `mystery.ts`, the words `lost`, `lose`, `game over`, `dead`, `die`, `hang`, `gallows` (whole words, in texts, names, comments and tests), and the brand name of the 1978 talking spelling toy (should be none). Report findings to the human.
  → Refs: MYST-4.4, MYST-9.7, MYST-10, MYST-13.5, MYST-16.5.

- [x] **24. Notes for the human**
  Tell the human: (a) steering `design.md` accessibility rule 3 now names Mystery Word too (done in this run, MYST-17.3); (b) at the time, Spell and Say It played the voice in quiet mode while the steering says they should not, and Mystery followed the steering (MYST-17.2); this gap was closed later by `.kiro/specs/quiet-autoplay/`; (c) a rebuilt toy screen starts a new bag, so the first word after a pack change can equal the last word before it (D7). Do not touch `docs/KIRO-LOG.md`.
  → Refs: MYST-17.

---

## Phase 5 — Bugfix: the keys must not move (found in task 22)

- [x] **25. Spec**
  Added MYST-18 to `requirements.md`, the "Stable layout" and "The idle moment" paragraphs and the Hear it rule to `design.md` (4.4).
  → Refs: MYST-18.1 to 18.5.

- [x] **26. Code**
  `MysteryDisplay.ts`: the wrong-letters and tries-left lines keep their place and use the class `no-show` when empty, never `hidden`. `ReplayButton.ts`: in a Mystery round that has ended, Hear it gets `no-show` and not `hidden`; Spell and Say It are unchanged. `mystery.css`: the `.no-show` rule (`visibility: hidden`); block sizes for the three lines (one row, two rows for message and wrong letters at 420 px and below); `.mystery-cell` has `box-sizing: border-box` and a fixed height; the `.mystery p[hidden]` rule is removed. The idle moment between rounds needs no code (design 4.4: the next word starts in the same call stack as the end of the round).
  → Refs: MYST-18.1 to 18.5.

- [x] **27. Tests for the stable layout**
  Changed tests that asserted the old `hidden` behaviour: `MysteryDisplay.test.ts` (the wrong-letters line "when there is none", and the lines "after the round ends"), `ReplayButton.test.ts` ("hidden once the round has ended"), and `ToyScreen.mystery.test.ts` (Hear it after a solved round). New: the lines stay attached, are not `hidden`, and empty ones have `no-show` (start, miss, solved, reveal); the ended Hear it has `no-show` and not `hidden`, and shows again at the next round; `mystery.css.test.ts` checks the cell and line block sizes, the `no-show` rule, and that `display: none` is used only for `.mystery[hidden]`. Spell and Say It tests are unchanged.
  → Refs: MYST-18.2, MYST-18.3, MYST-18.5.

- [x] **28. Measure the keys by hand (human)**
  In the browser at 800 px and at 320 px, with Mystery chosen, note the top of the A key at: round start, after the first miss, after a found letter, solved, reveal, the hold, and the next word. It must be the same for one word (it may differ between words whose cells wrap to a different number of rows). At 320 px also check the messages `NO Q. TRY ANOTHER!`, `YES! I IS IN IT`, `YOU FOUND IT!`, `THE WORD WAS`, `FIND THE WORD!`, a full wrong-letters line (6 letters) and a 20-letter custom word.
  → Refs: MYST-18.1 to 18.5.
