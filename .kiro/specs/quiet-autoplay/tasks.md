# Tasks: quiet-autoplay

---

- [x] **1. Write the bugfix spec**
  `bugfix.md`, `requirements.md`, `design.md` and this file.

- [x] **2. Fix the stale text in mystery-word**
  Change only what is now false: MYST-8.4 (last sentence) and MYST-17.2 in `requirements.md`, note 4 in section 7 of `design.md`, and task 24(b) in `tasks.md`. Each says the gap was closed by `quiet-autoplay`. Keep the rest of those texts.
  → Refs: QA-6.

- [x] **3. `cancelSpeech` in `speech-fallback.ts`**
  Export `cancelSpeech()`: call `cancel()` on the synth if there is one, inside `try`, never throw. Test in `speech-fallback.test.ts`: it calls `cancel` once on a fake synth; no synth, or a `cancel` that throws, does not throw.
  → Refs: QA-5.1.

- [x] **4. `AudioEngine.stopVoice`**
  In `engine.ts` as in design 6: tracked voice sources (`stop?`, `onended?` on `AudioBufferSourceNodeLike`), `#voiceEpoch`, `#playUrl` stale check (a stale request returns `true`), `playLetterSequence` epoch checks, `stopVoice()`, and `setQuiet(true)` calling it only on a change from off to on. Update the header comment ("quiet mode suppresses SFX only; a voice the round starts by itself is the caller's rule").
  Tests in `engine.test.ts`: `stopVoice` calls `stop` on a started source; it ends a letter sequence before the next letter and starts no further clip; it makes a request that is still loading play nothing and not fall back to speech; it calls `cancel` on the synth; `setQuiet(true)` stops the voice, a second `setQuiet(true)` and `setQuiet(false)` do not; a source whose `stop` throws is ignored.
  → Refs: QA-5.1.

- [x] **5. `createRoundAudio`**
  Create `web/src/lib/round-audio.ts` as in design 1. Tests `round-audio.test.ts` with a fake engine: quiet → both resolve, the engine is not called; not quiet → the same calls as the old handlers in `main.ts` (built-in entry with `isCurrent`, custom word as `{ word }`, `playLetterSequence(word)`); quiet read at call time (switch between calls); with a real `createRoundStore` quiet `START` reaches `typing` for Spell and Say It. Property QA-P1 with fast-check.
  → Refs: QA-1, QA-2, QA-7.

- [x] **6. Wire `main.ts`**
  Replace the inline `speakWord` and `spellLetters` with `createRoundAudio({ engine, isQuiet: () => settings.getState().quietMode, getTarget: () => store.getState().target })`. Nothing else changes in `main.ts`.
  → Refs: QA-1.4.

- [x] **7. LCD message**
  `GhostDisplay.ts`: optional `getQuiet`; `phaseMessage(state, quiet)` as in design 2. `ToyShell.ts` passes `getQuiet: () => settings.getState().quietMode`. Tests in `GhostDisplay.test.ts`: quiet → `TAP REPLAY TO HEAR!` in listening and typing for both modes; other phases unchanged; message at most 20 characters; no `getQuiet` or `false` → the old text for every phase.
  → Refs: QA-2.3, QA-5.5, QA-7.

- [x] **8. `ToyScreen` wiring**
  `ToyScreen.ts`: pass `getQuiet` to the shell; in the settings subscription, track `wasQuiet`; when quiet goes on while the round is `listening` dispatch `AUDIO_DONE`; redraw the LCD on every quiet change. Update the header comment.
  Tests `ToyScreen.quiet.test.ts` (fake engine with call counters, `createRoundAudio` handlers, real store, fake timers): Spell and Say It quiet rounds reach typing with no voice call and show the hint; Replay button and Space speak (Spell word, Say It letters); correct, miss and reveal start no voice and the reveal shows the word; quiet on during `listening` stops the voice and reaches typing; quiet on and off during typing starts nothing and keeps the attempt; the next round after quiet off speaks; not quiet → voice and old messages as before. Property QA-P2.
  Update the E8 test in `ToyScreen.test.ts`: it checked that the effect is still emitted with quiet on, which stays true for the reducer; reword it to say so and point to `round-audio.test.ts`.
  → Refs: QA-1 to QA-5, QA-7.

- [x] **9. Update the old specs' notes**
  `toy-core/design.md`: one line under the AudioEngine quiet-mode bullet as in design 9. Nothing else in `toy-core`, `voice` or `say-it-silent`.
  → Refs: QA-6.

- [x] **10. Checkpoint: human check**
  Human runs `npm run typecheck` and `npx vitest --run`, and sends any failures. Then in a browser: (1) quiet mode on, Spell: a new word is silent, the LCD says `TAP REPLAY TO HEAR!`, Replay and Space speak; (2) the same in Say It (letters); (3) a correct answer, a miss and a reveal are silent, the reveal shows the word; (4) press Replay and switch quiet on during the word: it stops, the round goes on; (5) quiet off in a round: nothing starts, the next word speaks; (6) at 320 px wide the hint is on one line; (7) with quiet mode off, everything sounds and reads as before; (8) Mystery in quiet mode is unchanged.
