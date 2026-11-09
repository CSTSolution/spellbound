# Tasks: mode switch now

Spec: `bugfix.md` in this folder (rules MS-1 to MS-14). Spec first, then code, then tests.

## Specs

- [x] **1. Write `bugfix.md`.**
- [x] **2. Update the older specs that this one replaces**, each saying so:
  `toy-core` REQ-9.1, REQ-9.2 (requirements), the `SET_MODE` rules, the effect list, the store note and property P5 (design), the `ModeSelector` and round-reducer task lines (tasks);
  `mystery-word` MYST-11.1, MYST-11.3, MYST-11.4 and the related line (requirements), decisions D2 and D3 and the `CANCEL` rows (design), the notes on tasks 3 and 16 (tasks).

## Code

- [x] **3. `shared/logic/round.ts`**: effect `drop`; new `SET_MODE` rules (MS-1 to MS-7).
- [x] **4. `shared/logic/mystery.ts`**: event `CANCEL`, effect `drop` (MS-3, MS-4, MS-5).
- [x] **5. `shared/logic/mode-switch.ts`** (new, pure): `planModeSwitch`, `shownMode` (MS-6).
- [x] **6. `web/src/store/round.ts`**: epoch for the end of audio, `drop` runs before listeners, optional `stopVoice` (MS-8, MS-9).
- [x] **7. `web/src/store/mystery.ts`**: `drop` cancels timers, bumps the round id, calls the optional `stopVoice`, before listeners (MS-8, MS-9).
- [x] **8. `web/src/components/ModeSelector.ts`**: `onSelect` replaces the dispatch (MS-6).
- [x] **9. `web/src/screens/ToyScreen.ts`**: `selectMode`, Mystery `stopVoice`, `roundBegun`, reveal letters cleared before a Mystery round (MS-3, MS-4, MS-10, MS-12).
- [x] **10. `web/src/main.ts`**: `stopVoice: () => engine.stopVoice()` for the round store (MS-8).
- [x] **10b. `web/src/screens/ToyScreen.ts`**: teardown calls `engine.stopVoice()` once, before the next screen mounts (MS-15). `main.ts` is unchanged: `switcher.show` already tears the old screen down before it mounts the new one.

## Tests

- [x] **11. `shared/logic/round.test.ts`**: example tests for every phase and every mode pair; property P5 (random events mixed with mode taps); P1 uses events without taps; the pending-mode tests use an outcome phase; P17 has the new model.
- [x] **12. `shared/logic/mystery.test.ts`**: `CANCEL` in every phase; property; P7 allows `drop`.
- [x] **13. `shared/logic/mode-switch.test.ts`** (new).
- [x] **14. `web/src/store/round.test.ts`**: a late `AUDIO_DONE` from a dropped round does not advance the new one; drop order; timers; nothing recorded.
- [x] **15. `web/src/store/mystery.test.ts`**: `CANCEL` and `stopVoice`.
- [x] **16. `web/src/components/ModeSelector.test.ts`**: `onSelect`; pressed state.
- [x] **17. `web/src/audio/engine.test.ts`**: a late `/api/say` clip and a late built-in clip after `stopVoice` never play; a letter sequence ends.
- [x] **18. `web/src/screens/ToyScreen.mystery.test.ts`**: the "applies at the next round" tests now describe the new rules.
- [x] **19. `web/src/screens/ToyScreen.switch.test.ts`** (new): exactly one round in each direction, nothing recorded, quiet stays silent, rapid tapping leaves one round, outcomes wait, splash, remount.
- [x] **19b. `web/src/screens/ToyScreen.test.ts`** (E11): teardown stops the voice once; through the screen switcher the stop comes before the next screen's first word (MS-15). The fake engines in `ToyScreen.{test,lifecycle,mystery.lifecycle,quiet,replay}.test.ts` got a `stopVoice` spy.

## Checks (the operator runs these)

- [x] **20. Type-check, then `vitest --run`, and send any failure back.**
- [x] **21. Hand check in a browser, phone width (320 px) and desktop:**
  tap each mode button during a word, during the "try again" moment, during the cheer and during a reveal; in Mystery while guessing and while the word shows;
  tap the same button twice; tap fast across all three buttons;
  with quiet mode on, switch and press Replay;
  with a custom pack and no browser voice, check the `WORD: ...` line;
  change pack and visit the grown-ups area and come back, and check the mode stays;
  check that the keypad does not move at any switch.
- [x] **22. Hand check for MS-15:** in Say It, while the letters are playing, change pack: only one letter sequence is heard (clips 400 ms apart). Repeat with Grown-ups: the letters stop at once and stay silent on the "Grown-ups only" screen. Come back: the first word still plays.

**Hand check, Nov 9 (Claude Code, built-in browser at 320x568, 390x664 and 1280x720):**
- All passed: a tap during a word, during try again and during Mystery guessing switches at once, and the old clip stops. Reveal and the Mystery ending finish first, then the tap applies. The active button does nothing. Fast tapping across all three buttons leaves one round. Quiet mode stays silent through every switch, and Replay still speaks. Dropped words left the saved cards unchanged, and a real reveal changed them. The mode stays after a pack change and after the grown-ups area.
- MS-15: a pack change during letters plays one sequence (clips about 410 ms apart, was about 200 ms). Opening Grown-ups during letters: no clip after that.
- Audio was checked by counting clip starts, not by ear. The `WORD: ...` line with no browser voice is covered by a test, not by hand.
