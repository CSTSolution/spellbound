# Requirements: toy-core

The toy-core spec covers the single-screen toy experience: word playback, keypad input, grading, feedback, and mode switching. It does not cover word-list management, spaced repetition scheduling, or the parent view.

---

## REQ-1 Word playback

**REQ-1.1** WHEN a round starts, the system SHALL play the TTS audio for the target word automatically (Spell mode) or spell it letter by letter with a pause between each letter (Say It mode).

**REQ-1.2** WHEN the word audio has been played, the system SHALL display a visible replay button so the child can hear the word again at any time during their turn.

**REQ-1.3** WHEN quiet mode is active, the system SHALL NOT auto-play audio on round start; the replay button SHALL be shown immediately so the child can initiate playback.

**REQ-1.4** WHEN a letter is spelled aloud (Say It mode), the system SHALL speak each letter individually using the same TTS voice, with a 400 ms gap between letters.

---

## REQ-2 Keypad input

**REQ-2.1** WHEN the child presses an on-screen key, the system SHALL append the corresponding letter to the current attempt and play a mechanical click sound.

**REQ-2.2** WHEN the child presses a physical keyboard letter key (A–Z, case-insensitive), the system SHALL treat it identically to pressing the matching on-screen key.

**REQ-2.3** WHEN the child presses Backspace (physical or on-screen), the system SHALL remove the last letter from the current attempt.

**REQ-2.4** WHEN the child presses Enter or the on-screen Submit key, the system SHALL grade the current attempt.

**REQ-2.5** WHEN quiet mode is active, the system SHALL suppress the key-click sound but SHALL still update the attempt display.

**REQ-2.6** WHEN the attempt display is empty and Backspace is pressed, the system SHALL do nothing (no error, no sound).

**REQ-2.7** WHEN the attempt display is empty and the Submit (Enter) key is pressed, the system SHALL do nothing (no grading, no miss recorded, no sound, no state change).

---

## REQ-3 Grading and normalisation

**REQ-3.1** WHEN the child submits an attempt, the system SHALL compare it to the target word using normalised comparison: trim leading/trailing whitespace, collapse internal whitespace, and compare case-insensitively.

**REQ-3.2** WHEN a word pack entry includes accepted alternative spellings (e.g. "colour" / "color"), the system SHALL treat any listed alternative as a correct answer.

**REQ-3.3** WHEN the normalised attempt matches the target or any accepted alternative, the system SHALL record the answer as correct.

**REQ-3.4** WHEN the normalised attempt does not match, the system SHALL record the answer as incorrect and increment the miss counter for this round.

**REQ-3.5** WHEN the grader compares strings, it SHALL NOT penalise for a single leading or trailing space that may arise from physical keyboard use.

---

## REQ-4 Two-miss reveal

**REQ-4.1** WHEN the miss counter for a round reaches 2, the system SHALL reveal the correct spelling on the LCD strip.

**REQ-4.2** WHEN the correct spelling is revealed, the system SHALL play the reveal tone and display the word with letters appearing one by one (120 ms apart), unless reduced-motion is active.

**REQ-4.3** WHEN reduced-motion is active and the reveal occurs, the system SHALL display the full word instantly instead of letter by letter.

**REQ-4.4** WHEN the reveal is complete, the system SHALL wait 2 seconds then advance to the next word automatically.

**REQ-4.5** WHEN a reveal occurs, the system SHALL record the word as missed for spaced-repetition purposes (even though the round ends without a typed answer).

---

## REQ-5 Correct-answer feedback

**REQ-5.1** WHEN the child answers correctly, the system SHALL display a success state on the LCD (green flash or ✓), animate the ghost, and play the correct-answer chime — unless quiet mode suppresses the chime.

**REQ-5.2** WHEN quiet mode is active and the answer is correct, the system SHALL still show the visual success state and ghost animation.

**REQ-5.3** WHEN reduced-motion is active and the answer is correct, the system SHALL show the success state without animation (static ghost expression change only).

**REQ-5.4** WHEN the success feedback is complete (≤ 2 s), the system SHALL advance to the next word.

---

## REQ-6 Wrong-answer feedback (first miss)

**REQ-6.1** WHEN the child's first attempt is wrong, the system SHALL play the "oooh, nearly!" sound and show a gentle shake on the LCD, clearing the attempt for a retry.

**REQ-6.2** WHEN quiet mode is active, the system SHALL suppress the "oooh" sound but still show the LCD shake (or, if reduced-motion is also active, a neutral static LCD state).

**REQ-6.3** WHEN reduced-motion is active and the first miss occurs, the system SHALL NOT shake the LCD; it SHALL clear the attempt and show a static "Try again" message.

---

## REQ-7 Spell mode

**REQ-7.1** WHEN Spell mode is selected, the system SHALL play the full word audio at round start (subject to REQ-1.3 for quiet mode).

**REQ-7.2** WHEN Spell mode is active, the LCD SHALL display a prompt such as "Spell it!" while the child types.

---

## REQ-8 Say It mode

**REQ-8.1** WHEN Say It mode is selected, the system SHALL spell the word letter by letter at round start (REQ-1.4), not speak the full word.

**REQ-8.2** WHEN Say It mode is active, the LCD SHALL display a prompt such as "Type it!" while the child types.

**REQ-8.3** WHEN the replay button is pressed in Say It mode, the system SHALL repeat the letter-by-letter spelling, not the full-word audio.

---

## REQ-9 Mode switching

> **Changed by `.kiro/specs/mode-switch-now/`.** REQ-9.1 and REQ-9.2 used to say that a switch waits for the next round. A child saw the button change while the screen stayed in the old mode, so that is replaced.

**REQ-9.1** WHEN the child or parent selects a different mode (Spell, Say It or Mystery) while the word is being heard or typed (round phases `listening`, `typing`, `feedback-miss`), the system SHALL switch at once. Spell ↔ Say It SHALL keep the same word and restart it in the new mode (attempt cleared, misses 0, the new mode's audio plays). A switch into or out of Mystery SHALL drop the current word and start a round of the new mode straight away. The dropped word SHALL record nothing. Selecting the mode that is already shown as pressed SHALL do nothing.

**REQ-9.2** WHEN the outcome of a round is showing (`feedback-correct`, `reveal`) and the mode is switched, the system SHALL let the outcome finish and SHALL apply the new mode at the next round. *(Was: this applied to every phase of a round in progress.)*

---

## REQ-10 Built-in word packs

**REQ-10.1** WHEN the app loads for the first time, the system SHALL have at least one built-in word pack available offline with no network request required.

**REQ-10.2** Built-in packs SHALL include: Level 1 (age 6–7), Level 2 (age 7–8), Level 3 (age 8–9), Level 4 (age 9–10), and Halloween.

**REQ-10.3** WHEN a built-in pack is selected, all word audio SHALL be served from pre-bundled audio files (no TTS API call needed).

**REQ-10.4** Each word entry in a pack MAY include a list of accepted alternative spellings; the grader SHALL honour them per REQ-3.2.
