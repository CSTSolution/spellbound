# Tasks: toy-core

Each task is a small, shippable unit. Complete them in order; later tasks depend on earlier ones.

---

## Phase 1 — Shared logic

- [x] **1. Define shared types**
  Create `shared/types/index.ts` with `WordEntry`, `GradeResult`, `SrsCard`, and `RoundState` as specified in `design.md`.

- [x] **2. Implement `grading.ts`**
  Create `shared/logic/grading.ts` with `normalise(s: string): string` and `grade(attempt: string, entry: WordEntry): GradeResult`.
  → Refs: REQ-3.1, REQ-3.2, REQ-3.3, REQ-3.4, REQ-3.5.

- [x] **3. Property-based tests for `grading.ts`**
  Create `shared/logic/grading.test.ts` using Vitest + fast-check. Implement all 6 properties (P1–P6) from `design.md`.

- [x] **4. Implement `word-clean.ts`**
  Create `shared/logic/word-clean.ts` with `clean(words: string[]): string[]`.
  → Refs: REQ-10.4 (word entries may have alternatives; clean handles raw strings from OCR).

- [x] **5. Property-based tests for `word-clean.ts`**
  Create `shared/logic/word-clean.test.ts`. Implement all 5 properties (P1–P5) from `design.md`.

- [x] **6. Implement `srs.ts`**
  Create `shared/logic/srs.ts` with `scheduleCorrect(card: SrsCard, now: number): SrsCard` and `scheduleIncorrect(card: SrsCard, now: number): SrsCard`.

- [x] **7. Property-based tests for `srs.ts`**
  Create `shared/logic/srs.test.ts`. Implement all 5 properties (P1–P5) from `design.md`.

---

## Phase 2 — Audio engine

- [x] **8. Implement `AudioEngine`**
  Create `web/src/audio/sfx.ts` with synthesised SFX recipes (Web Audio API oscillators + gain envelopes; no binary assets). Create `web/src/audio/engine.ts` with constructor-injected `AudioContext` factory for testability; API: `play(name)`, `playWord(word)`, `playLetter(letter)`, `setQuiet(on)`, `preload(manifest)`, optional `onError` callback. Export `getDefaultEngine()` lazy singleton for the app. Quiet mode suppresses SFX only; word/letter TTS always plays (REQ-2.5, REQ-5.1). Missing or failed audio resolves quietly — never throws.
  → Refs: REQ-2.1, REQ-2.5, REQ-5.1, REQ-6.1.

- [x] **9. Add word-audio manifest and placeholder README; write engine tests**
  Create `web/src/audio/word-manifest.ts` exporting `wordAudioUrl(word)` and `letterAudioUrl(letter)` helpers. Add `web/public/audio/words/README.md` explaining the TTS server naming convention. Write `web/src/audio/engine.test.ts` with a fake `AudioContext`; include example tests for each SFX, missing-word audio, and fast-check property Audio P1 (quiet mode: no SFX, word/letter calls complete) from `design.md`.

---

## Phase 3 — Built-in word packs

- [x] **10. Define built-in pack data**
  Created `shared/packs/built-in.ts` with the `WordPack` type, `packWordAudioUrl()` helper (formula: `/audio/words/<word>.mp3`), and 5 packs × 20 words: Level 1 (ages 6–7, CVC/sight words), Level 2 (ages 7–8, blends/digraphs), Level 3 (ages 8–9, vowel teams/inflections), Level 4 (ages 9–10, multi-syllable + British alternatives), Halloween (kid-friendly). Pack data lives in `shared/` so both `web/` and `server/` can import it without cross-boundary violations. Created `web/src/lib/packs.ts` as a thin re-export of `BUILT_IN_PACKS` for the frontend. Tests in `shared/packs/built-in.test.ts` cover properties P1–P4 (all words survive `clean()` unchanged; no within-pack duplicates; `audioUrl` matches the URL rule; every entry grades correct against itself and its alternatives).
  → Refs: REQ-10.1, REQ-10.2, REQ-10.3, REQ-10.4.

---

## Phase 4 — Round state and grading integration

- [x] **11. Implement round reducer and store**
  Create `shared/logic/round.ts` exporting `roundReducer(state, event) => { state, effects }`.
  Events: `START {entry, mode}`, `AUDIO_DONE`, `LETTER {letter}`, `BACKSPACE`, `SUBMIT`,
  `FEEDBACK_DONE`, `REVEAL_DONE`, `SET_MODE {mode}`.
  Effects are plain data: `sfx`, `speakWord`, `spellLetters`, `srs`, `timer` — no I/O in the reducer.
  Rules: letters A–Z only, stored lowercase, max 20 chars; LETTER/BACKSPACE/SUBMIT ignored outside
  typing phase; BACKSPACE on empty → same state, no effects (REQ-2.6); first miss → feedback-miss,
  miss sfx, attempt cleared, back to typing; second miss → reveal, reveal sfx, srs missed,
  timer 2000 ms → REVEAL_DONE; correct → feedback-correct, correct sfx, srs correct,
  timer 2000 ms → FEEDBACK_DONE; SET_MODE mid-round sets pendingMode, applied at next START (REQ-9.2);
  START in spell mode emits speakWord, in say-it mode emits spellLetters (REQ-7.1, REQ-8.1).
  Create `web/src/store/round.ts`: framework-free observable store (subscribe/getState/dispatch)
  wrapping roundReducer; effect handlers injected at construction for testability.
  Update `shared/types/index.ts` to add `idle` phase and `pendingMode` field to `RoundState`.
  Fix `web/src/audio/word-manifest.ts` to re-export `packWordAudioUrl` from `shared/packs/built-in.ts`
  as `wordAudioUrl` instead of duplicating the formula.
  → Refs: REQ-2.3, REQ-2.4, REQ-2.6, REQ-3.1–REQ-3.5, REQ-4.1, REQ-4.5, REQ-7.1, REQ-8.1, REQ-9.2.

- [x] **12. Unit and property-based tests for round reducer and store**
  Create `shared/logic/round.test.ts` with example tests for every path (correct, first-miss,
  two-miss reveal, BACKSPACE on empty, SET_MODE mid-round, AUDIO_DONE transition) plus fast-check
  properties P1–P6 from `design.md`:
  P1 — misses never exceed 2 and never decrease within a round;
  P2 — after correct or reveal, LETTER/BACKSPACE/SUBMIT change nothing until next START;
  P3 — attempt always matches `/^[a-z]{0,20}$/`;
  P4 — every finished round emits exactly one srs effect;
  P5 — SET_MODE during a round never changes the current round mode;
  P6 — BACKSPACE on empty attempt returns same state and no effects.
  Create `web/src/store/round.test.ts` verifying the store runs effects through injected fakes.

---

## Phase 5 — UI components

- [ ] **13. Implement `LetterKey` component**
  Renders a single chunky key. Props: `letter`, `onPress`. Applies press animation (2 px drop, shadow shrink, 80 ms) and calls `AudioEngine.play('key-click')`. Has `aria-label="letter X"`. Target size ≥ 48 × 48 px.
  → Refs: REQ-2.1, REQ-2.2, design.md key styles.

- [ ] **14. Implement `Keypad` component**
  Renders 26 `LetterKey` components plus `BackspaceKey` and `SubmitKey`. Passes `onPress` callbacks into the round store. Maps to `web/src/components/Keypad.ts`.
  → Refs: REQ-2.1, REQ-2.3, REQ-2.4.

- [ ] **15. Implement `AttemptDisplay` component**
  Shows the current attempt on the LCD strip. Updates reactively from round store. Has `role="status" aria-live="polite"`.
  → Refs: REQ-2.1, REQ-2.3, design.md.

- [ ] **16. Implement `GhostDisplay` component**
  Shows the ghost sprite and LCD text message (e.g. "Spell it!", "Try again!", revealed word). Changes static expression on correct/miss/reveal. Animates only when `reducedMotion` is false.
  → Refs: REQ-5.1–REQ-5.3, REQ-6.1–REQ-6.3, REQ-4.2–REQ-4.3, design.md.

- [ ] **17. Implement `ReplayButton` component**
  Always visible during `typing` phase. On click: plays word audio (Spell mode) or letter sequence (Say It mode). Keyboard shortcut: Space.
  → Refs: REQ-1.2, REQ-1.3, REQ-8.3.

- [ ] **18. Implement `ModeSelector` component**
  Toggle between Spell and Say It. Switches apply from the next round (REQ-9.2). Keyboard-accessible.
  → Refs: REQ-7.1–REQ-7.2, REQ-8.1–REQ-8.2, REQ-9.1–REQ-9.2.

- [ ] **19. Implement `ToyShell` component**
  Composes `GhostDisplay`, `AttemptDisplay`, `FeedbackOverlay`, `ReplayButton`, `Keypad`. Applies the orange shell styling (CSS from design.md). Traps focus during active play.
  → Refs: REQ-1.1, design.md visual language.

- [ ] **20. Implement `ToyScreen`**
  Top-level screen. Wires together `ToyShell` and `ModeSelector`. Attaches `window` keyboard listener (A–Z → `appendLetter`, Backspace, Enter/Space). Starts first round on mount with the selected pack.
  → Refs: REQ-2.2, REQ-2.3, REQ-2.4, REQ-1.2, REQ-9.1.

---

## Phase 6 — Feedback timers and reveal

- [ ] **21. Wire correct-answer flow**
  After `submitAttempt` returns correct: play `correct` sound, trigger ghost animation, wait 2 s, call `startRound` with next word.
  → Refs: REQ-5.1–REQ-5.4.

- [ ] **22. Wire first-miss flow**
  After `submitAttempt` returns first-miss: play `miss` sound, trigger LCD shake (or static clear if reduced-motion), clear attempt after animation.
  → Refs: REQ-6.1–REQ-6.3.

- [ ] **23. Wire reveal flow**
  After `submitAttempt` returns second-miss: play `reveal` sound, show letter-by-letter reveal (or instant if reduced-motion), wait 2 s, advance to next word.
  → Refs: REQ-4.1–REQ-4.4.

---

## Phase 7 — Accessibility and settings

- [ ] **24. Physical keyboard integration**
  Verify full Spell and Say It flows are completeable with keyboard only. Document key map in a code comment in `ToyScreen`.
  → Refs: REQ-2.2, design.md keyboard-only play.

- [ ] **25. Reduced-motion support**
  Read `prefers-reduced-motion` at startup. Expose `reducedMotion` flag in app store. Add in-app toggle persisted to `localStorage`. Pass flag to all animating components.
  → Refs: REQ-4.3, REQ-5.3, REQ-6.3, design.md motion rules.

- [ ] **26. Quiet mode**
  Add quiet-mode toggle (speaker icon) in `ToyShell`. Persisted to `localStorage`. Wire to `AudioEngine.setQuiet`.
  → Refs: REQ-1.3, REQ-2.5, REQ-5.2, REQ-6.2.

- [ ] **27. Dyslexia-friendly font option**
  Add font toggle in settings. When on, swap non-LCD text to `OpenDyslexic`. Persist to `localStorage`.
  → Refs: design.md typography.

---

## Phase 8 — Say It mode audio

- [ ] **28. Implement letter-by-letter TTS playback**
  In `AudioEngine`, add `playLetterSequence(word: string): Promise<void>` that plays `letter-{X}` audio files with 400 ms gaps. Used by Say It mode and ReplayButton.
  → Refs: REQ-1.4, REQ-8.1, REQ-8.3.

---

## Phase 9 — Smoke test and polish

- [ ] **29. End-to-end smoke check**
  Manually verify (or write a Vitest browser test) that: (a) a correct answer in Spell mode advances to next word, (b) two wrong answers trigger the reveal, (c) Say It mode spells letters aloud, (d) all flows work with keyboard only, (e) quiet mode suppresses SFX, (f) reduced-motion disables animations.

- [ ] **30. Verify contrast and target sizes**
  Check LCD text and shell labels meet WCAG AA contrast. Verify all interactive elements ≥ 44 × 44 px.
  → Refs: design.md accessibility rules.
