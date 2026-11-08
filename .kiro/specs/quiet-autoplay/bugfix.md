# Bugfix spec: quiet mode still talks in Spell and Say It

## Current behaviour

Steering `design.md` (sound rules): "Quiet mode: when enabled, suppress all
sounds except TTS voice. No auto-play of TTS in quiet mode — require a
tap/click to hear the word." `toy-core` REQ-1.3 and `voice` VOICE-9.8 say the
same.

Spell and Say It break it. With quiet mode on, `START` still emits the
`speakWord` (Spell) or `spellLetters` (Say It) effect, and the handlers in
`main.ts` play it. A parent who turns on quiet mode in a classroom or on a bus
gets a talking toy. Mystery Word already follows the rule (MYST-8.4,
`createMysteryAudio`).

## Expected behaviour

In quiet mode:

- Spell and Say It start a word with no voice, no letter clips and no sound.
  The child goes straight to typing, and the round does not wait for an
  audio-done event.
- The LCD says how to hear the word, in short kind words that fit at 320 px.
- Replay stays available and speaks when pressed, as does Space. Say It's
  Replay plays what Say It normally plays (the letters). A press is a request,
  so it is allowed in quiet mode.
- Correct, miss and reveal stay silent unless the child asks. The word still
  shows on the LCD in the reveal.
- Turning quiet mode on or off in the middle of a round does not break the
  round. A voice that is playing when quiet mode is switched on stops.

Not in quiet mode, nothing changes.

## Reproduction steps

1. Open the app, press the quiet button (🔕 shown), start a round in Spell.
2. The word is spoken by itself. In Say It the letters are spoken by
   themselves.

## Root cause

The decision "is a voice allowed to start by itself?" was never made for the
round effects. The engine's comment ("quiet mode suppresses SFX only; TTS is
never muted", REQ-2.5, REQ-5.1) is right for a voice the child asks for, and
the `say-it-silent` and `voice` fixes kept it that way for the voice that the
round starts. `speakWord` and `spellLetters` in `main.ts` call the engine
without asking `isQuiet`. The Mystery handlers do ask, in
`createMysteryAudio`; the other two modes had no such place.

The engine also cannot stop a voice: `startBuffer` keeps no handle on the
source, and `playLetterSequence` has no way to end early. So switching quiet
mode on in the middle of a word would leave the word playing.

## Fix

See `design.md`. In short:

1. `web/src/lib/round-audio.ts` (new): `createRoundAudio({ engine, isQuiet,
   getTarget })` returns the `speakWord` and `spellLetters` handlers. In quiet
   mode both resolve at once without touching the engine, so the store's
   existing `.then` dispatches `AUDIO_DONE` and the round reaches typing. Not
   in quiet mode they do what `main.ts` did. This is the one place for the
   decision, like `createMysteryAudio`. The reducer and the store are not
   changed.
2. `main.ts` builds the two handlers with `createRoundAudio` and
   `isQuiet: () => settings.getState().quietMode`.
3. `GhostDisplay` gets an optional `getQuiet`; in quiet mode the typing and
   listening messages read `TAP REPLAY TO HEAR!`.
4. `AudioEngine.stopVoice()` (new) ends the voice that is playing and the rest
   of a letter sequence. `setQuiet(true)` calls it when quiet mode goes from
   off to on. `speech-fallback.ts` gets `cancelSpeech()`.
5. `ToyScreen` re-draws the LCD when quiet mode changes, and if the round is
   in `listening` when quiet mode goes on, it dispatches `AUDIO_DONE` so the
   round does not wait for a voice that was stopped.

## Regression tests

| Test | Where | Verifies |
|------|-------|----------|
| Quiet: `speakWord` and `spellLetters` resolve, the engine is not called | `round-audio.test.ts` | QA-1 |
| Not quiet: the same engine calls as before this fix | `round-audio.test.ts` | QA-7 |
| Property: quiet on, any events, no auto voice, round reaches typing and finishes | `round-audio.test.ts` | QA-1, QA-2 |
| Property: quiet on, any actions including replay, no voice unless a replay was requested after the last start | `ToyScreen.quiet.test.ts` | QA-1, QA-3 |
| Quiet round in Spell and Say It: typing, no voice call, hint on the LCD | `ToyScreen.quiet.test.ts` | QA-1, QA-2 |
| Replay button and Space speak in quiet mode (Spell word, Say It letters) | `ToyScreen.quiet.test.ts` | QA-3 |
| Correct, miss and reveal: no voice; the reveal shows the word | `ToyScreen.quiet.test.ts` | QA-4 |
| Quiet on during listening: voice stopped, round reaches typing; off during a round: no voice starts | `ToyScreen.quiet.test.ts` | QA-5 |
| Not quiet: same effects, same messages | `ToyScreen.quiet.test.ts`, `GhostDisplay.test.ts` | QA-7 |
| `stopVoice` stops sources, ends a letter sequence, drops a request still loading; `setQuiet(true)` calls it only on a change | `engine.test.ts` | QA-5 |
| `cancelSpeech` calls `cancel`, never throws | `speech-fallback.test.ts` | QA-5 |

## Files changed

See `tasks.md`.
