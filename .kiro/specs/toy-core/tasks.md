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
  timer 2000 ms → FEEDBACK_DONE; SET_MODE while an outcome shows sets pendingMode, applied at next START (REQ-9.2, as changed by `mode-switch-now`; before that it queued in every phase);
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

- [x] **13. Implement `LetterKey` component**
  Created `web/src/components/LetterKey.ts`. Renders a single chunky `<button>` with `aria-label="letter X"`. On pointerdown: adds `.pressed` CSS class (2 px translateY + shadow shrink), removes it on pointerup/pointerleave. On click: calls `onPress(letter)`. Target size ≥ 48 × 48 px enforced in `web/src/styles/keypad.css`.
  → Refs: REQ-2.1, REQ-2.2, design.md key styles.

- [x] **14. Implement `Keypad` component**
  Created `web/src/components/Keypad.ts`. Renders 26 `LetterKey` instances in a 3-row QWERTY layout plus `BackspaceKey` (⌫) and `SubmitKey` (↵). On press dispatches `LETTER`/`BACKSPACE`/`SUBMIT` to the store.
  → Refs: REQ-2.1, REQ-2.3, REQ-2.4.

- [x] **15. Implement `AttemptDisplay` component**
  Created `web/src/components/AttemptDisplay.ts`. Shows current `state.attempt` as spaced characters on the LCD strip. Has `role="status" aria-live="polite"`. Subscribes to store; adds `.shake` class on `feedback-miss` (removed when phase changes) unless `reducedMotion` is true.
  → Refs: REQ-2.1, REQ-2.3, design.md.

- [x] **16. Implement `GhostDisplay` component**
  Created `web/src/components/GhostDisplay.ts`. Inline SVG ghost with five expression states: `idle`, `listening`, `cheer` (correct), `oops` (miss), `reveal`. Switches expression and text message based on store phase. Adds `.ghost--bounce` class on `feedback-correct` and `.ghost--wobble` on `feedback-miss` when `reducedMotion` is false.
  → Refs: REQ-5.1–REQ-5.3, REQ-6.1–REQ-6.3, REQ-4.2–REQ-4.3, design.md.

- [x] **17. Implement `ReplayButton` component**
  Created `web/src/components/ReplayButton.ts`. Visible only during `typing` and `listening` phases. On click triggers `speakWord` (Spell mode) or `spellLetters` (Say It mode) via injected `onReplay` callback. Space key is handled by `ToyScreen`'s keyboard listener (not duplicated here).
  → Refs: REQ-1.2, REQ-1.3, REQ-8.3.

- [x] **18. Implement `ModeSelector` component**
  Created `web/src/components/ModeSelector.ts`. Two `<button>` tabs: "Spell" and "Say It". Active tab has `aria-pressed="true"`. On click dispatches `SET_MODE` to the store (since `mode-switch-now`: it calls `onSelect`, and `ToyScreen` decides). Keyboard-accessible; both tabs are in natural tab order.
  → Refs: REQ-7.1–REQ-7.2, REQ-8.1–REQ-8.2, REQ-9.1–REQ-9.2.

- [x] **19. Implement `ToyShell` component**
  Created `web/src/components/ToyShell.ts`. Composes `GhostDisplay`, `AttemptDisplay`, `ReplayButton`, `Keypad` inside an orange-shell `<div>`. Applies CSS from `web/src/styles/shell.css`. Settings row contains quiet-mode and reduced-motion toggles.
  → Refs: REQ-1.1, design.md visual language.

- [x] **20. Implement `ToyScreen`**
  Created `web/src/screens/ToyScreen.ts`. Composes `ToyShell` and `ModeSelector`. Attaches `keydown` listener on `window` (A–Z → `LETTER`, Backspace → `BACKSPACE`, Enter → `SUBMIT`, Space → replay). Shows a "Press any key or tap to start" splash until the first user gesture (browser autoplay unlock). Starts with Level 1 pack; picks next word at random without repeating the previous.
  Created `web/index.html` and `web/src/main.ts` (composition root).
  Created `web/vite.config.ts` with `root: 'web'`.
  Updated root `package.json` to add `dev`, `build`, `preview` scripts and `vite`/`happy-dom` devDependencies.
  → Refs: REQ-2.2, REQ-2.3, REQ-2.4, REQ-1.2, REQ-9.1.

---

## Phase 6 — Feedback timers and reveal

- [x] **21. Wire correct-answer flow**
  The store's `timer` effect handler calls `setTimeout(2000, FEEDBACK_DONE)`. `GhostDisplay` adds `.ghost--bounce` class on `feedback-correct` (suppressed when `reducedMotion`). LCD flashes green via CSS class `.lcd--flash`. After `FEEDBACK_DONE` the store transitions to `idle`; `ToyScreen` auto-starts the next word.
  → Refs: REQ-5.1–REQ-5.4.

- [x] **22. Wire first-miss flow**
  The store's timer (200 ms) fires `FEEDBACK_DONE` which returns to `typing`. `AttemptDisplay` adds `.shake` class on `feedback-miss`; CSS animation runs for 300 ms and is removed on next store update. With `reducedMotion=true` the class is never added and a static "Try again!" text is shown.
  → Refs: REQ-6.1–REQ-6.3.

- [x] **23. Wire reveal flow**
  On `reveal` phase, `GhostDisplay` shows the target word letter-by-letter with 120 ms `setTimeout` stagger (unless `reducedMotion`, in which case the full word appears instantly). The store's 2 s `REVEAL_DONE` timer fires, transitioning to `idle`; `ToyScreen` advances to the next word.
  → Refs: REQ-4.1–REQ-4.4.

---

## Phase 7 — Accessibility and settings

- [x] **24. Physical keyboard integration**
  Verify full Spell and Say It flows are completeable with keyboard only. Document key map in a code comment in `ToyScreen`.
  Key map (already wired in ToyScreen.ts, now formally documented):
  - `A`–`Z` (case-insensitive): append letter → `LETTER` event
  - `Backspace`: remove last letter → `BACKSPACE` event
  - `Enter`: submit attempt → `SUBMIT` event
  - `Space`: replay word audio (Spell mode) or letter sequence (Say It mode)
  - Any key while splash is shown: dismiss splash and start first round
  Tab order: Replay → Submit → ModeSelector (letter keys respond to `keydown`, not focus).
  → Refs: REQ-2.2, design.md keyboard-only play.

- [x] **25. Reduced-motion support**
  Read `prefers-reduced-motion` at startup. Store `reducedMotion` flag in
  `web/src/store/settings.ts` (`SettingsStore`). Add in-app toggle persisted to
  `localStorage` (all localStorage access wrapped in try/catch). Pass flag to
  `GhostDisplay`, `AttemptDisplay` via `getReducedMotion` callback from settings
  store. `ToyScreen` and `ToyShell` delegate to `SettingsStore` instead of
  holding local state.
  → Refs: REQ-4.3, REQ-5.3, REQ-6.3, design.md motion rules.

- [x] **26. Quiet mode**
  Add quiet-mode toggle (speaker icon) in `ToyShell`. Persisted to `localStorage`
  (try/catch). Wire to `AudioEngine.setQuiet`. State lives in `SettingsStore`.
  → Refs: REQ-1.3, REQ-2.5, REQ-5.2, REQ-6.2.

- [x] **27. Dyslexia-friendly font option**
  Add dyslexia-friendly font toggle in settings. When on, apply font stack
  `'OpenDyslexic', 'Lexend', 'Comic Sans MS', system-ui` plus wider
  letter-spacing (`0.05em`) and word-spacing (`0.1em`) to all non-LCD text.
  Do NOT load a third-party font file — fall through the stack to whatever is
  installed. Persist to `localStorage` (try/catch). State lives in `SettingsStore`.
  Applied via a data attribute on `<html>` (`data-dyslexia-font="true"`), CSS
  handles the font swap. `ToyShell` shows a toggle button labelled "Aa".
  → Refs: design.md typography.

  **`SettingsStore` (`web/src/store/settings.ts`):**
  - Holds `{ reducedMotion, quietMode, dyslexiaFont }`.
  - Reads OS `prefers-reduced-motion` on init (try/catch for matchMedia).
  - All localStorage reads/writes in try/catch.
  - Exposes `subscribe`, `getState`, `setReducedMotion`, `setQuietMode`, `setDyslexiaFont`.
  - Tests in `web/src/store/settings.test.ts`.

---

## Phase 8 — Say It mode audio

- [x] **28. Implement letter-by-letter TTS playback**
  In `AudioEngine`, add `playLetterSequence(word: string): Promise<void>` that
  plays `playLetter(letter)` for each letter in `word` with 400 ms gaps between
  calls (using a `sleep` helper). Quiet mode does NOT suppress letter audio.
  Falls back to `speakLettersWithFallback` when `playLetter` fails (already
  handled by playLetter's internal error swallowing + onError callback).
  Wire `playLetterSequence` in `ToyScreen.doReplay()` and in the `spellLetters`
  effect handler passed to `createRoundStore`.
  → Refs: REQ-1.4, REQ-8.1, REQ-8.3.

---

## Phase 9 — Smoke test and polish

- [x] **29. End-to-end smoke tests (happy-dom)**
  Create `web/src/screens/ToyScreen.test.ts` with Vitest + happy-dom.
  Use fake audio (no real AudioContext), fake timers (`vi.useFakeTimers`), and
  a fake SpeechSynthesis. Tests:
  (a) Correct answer in Spell mode advances to next word (phase → `feedback-correct`
      then, after timer, → `idle` → new round starts).
  (b) Two wrong answers trigger the reveal phase and then auto-advance.
  (c) Say It mode: dispatching `START` with `mode: 'say-it'` emits `spellLetters`
      effect (not `speakWord`).
  (d) Keyboard-only flow: `keydown` events for A–Z, Backspace, Enter produce the
      correct store transitions.
  (e) Quiet mode suppresses SFX: `playSfx` not called when `quietMode = true`.
  (f) Reduced motion disables animation classes: `.ghost--bounce` and
      `.lcd-attempt--shake` are not added when `reducedMotion = true`.
  → Refs: All toy-core REQs.

- [x] **30. Verify contrast and target sizes**
  Check LCD text and shell labels meet WCAG AA contrast. Verify all interactive elements ≥ 44 × 44 px.
  Fixed in bugfix spec `mobile-keypad-contrast`:
  — `.lcd-attempt` moved inside `.lcd-strip` (black bg); attempt text now ~10.5:1 (was ~2.3:1 on orange).
  — `.shell-icon-btn` rest state changed to `--shell-base` bg + `#1A0A2E` text; ~10:1 (was ~3.6:1 fail).
  — Keypad uses fluid CSS grid (`--row-cols`) so all keys meet 44 px minimum on every viewport ≥ 320 px.
  — Keypad redesigned to A–Z alphabetical layout with 7 keys/row, meeting ≥44 px at 320 px.
  → Refs: design.md accessibility rules.
