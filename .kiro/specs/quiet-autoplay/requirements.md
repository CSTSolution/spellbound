# Requirements: quiet-autoplay

Supplements `toy-core` (REQ-1.3, REQ-2.5), `voice` (VOICE-9.8), `mystery-word`
(MYST-8.4) and steering `design.md` (sound rules). EARS keywords in capitals.

---

## QA-1 No voice by itself

**QA-1.1** WHILE quiet mode is on, WHEN a Spell round starts, THE system SHALL NOT speak the word, play a recorded clip of it, or use the browser voice.

**QA-1.2** WHILE quiet mode is on, WHEN a Say It round starts, THE system SHALL NOT play any letter clip or speak any letter.

**QA-1.3** WHILE quiet mode is on, THE system SHALL NOT play any sound effect (unchanged: REQ-2.5).

**QA-1.4** THE decision SHALL be made in one place (`createRoundAudio`), by asking `isQuiet()` when the voice effect runs. THE round reducer and the round store SHALL NOT read settings.

## QA-2 The round does not wait

**QA-2.1** WHILE quiet mode is on, THE round SHALL reach `typing` after `START` without waiting for any audio event. The `AUDIO_DONE` that moves it there SHALL come from the skipped voice effect resolving, not from a timer or a user action.

**QA-2.2** WHILE quiet mode is on, THE round SHALL be able to finish (correct, or two misses and the reveal) and the next round SHALL start, as when quiet mode is off.

**QA-2.3** WHILE quiet mode is on, THE LCD SHALL say `TAP REPLAY TO HEAR!` in place of the typing and listening messages of Spell and Say It. THE text SHALL be at most 20 characters, so that it fits on one line of the LCD at 320 px wide.

## QA-3 A press is a request

**QA-3.1** WHILE quiet mode is on, WHEN the child presses Replay or Space during `listening` or `typing`, THE system SHALL speak as it does when quiet mode is off: the word in Spell (recording, then browser voice), the letters in Say It.

**QA-3.2** THE Replay button SHALL stay visible in `listening` and `typing` in quiet mode (REQ-1.3).

**QA-3.3** Mystery Word is unchanged (MYST-8.4).

## QA-4 The end of a round

**QA-4.1** WHILE quiet mode is on, correct, miss and reveal SHALL start no voice. THE reveal SHALL still show the word on the LCD.

**QA-4.2** A press of Replay or Space SHALL be the only thing that starts a voice (after the last round start).

## QA-5 Quiet mode changes in the middle of a round

**QA-5.1** WHEN quiet mode goes on while a voice is playing, THE voice SHALL stop: a playing clip, the browser voice, and the rest of a letter sequence.

**QA-5.2** WHEN quiet mode goes on while the round is in `listening`, THE round SHALL move to `typing` at once.

**QA-5.3** WHEN quiet mode goes on or off, THE round state (phase, target, attempt, misses) SHALL NOT change except as QA-5.2 says.

**QA-5.4** WHEN quiet mode goes off in the middle of a round, THE system SHALL NOT start a voice by itself. THE next round SHALL speak as usual.

**QA-5.5** WHEN quiet mode goes on or off, THE LCD message SHALL follow the new setting at once.

## QA-6 Out of scope

**QA-6.1** Not in this spec: the reducer, the practice engine, spaced repetition, the service worker, the guard, `api-client.ts`, the server, sound effects, Mystery Word behaviour.

## QA-7 Not in quiet mode, nothing changes

**QA-7.1** WHILE quiet mode is off, THE effects, engine calls, LCD messages and timing of Spell and Say It SHALL be exactly as before this fix.
