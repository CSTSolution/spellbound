# Design: quiet-autoplay

Supplements `.kiro/steering/design.md` (sound rules) for this bugfix.

---

## 1. Where the decision lives

One new module, `web/src/lib/round-audio.ts`, in the same shape as
`createMysteryAudio` (`lib/mystery-audio.ts`) and asking `isQuiet` the same way:

```ts
export type RoundAudioDeps = {
  engine: Pick<AudioEngine, 'speakEntry' | 'playLetterSequence'>;
  isQuiet: () => boolean;
  /** The target of the round now, so a built-in word plays its recording. */
  getTarget: () => WordEntry | null;
};

export function createRoundAudio(deps: RoundAudioDeps):
  Pick<EffectHandlers, 'speakWord' | 'spellLetters'>
```

- `speakWord(word)`: IF `isQuiet()` resolve at once. Else what `main.ts` did:
  `engine.speakEntry(target matches word ? target : { word }, { isCurrent })`.
- `spellLetters(word)`: IF `isQuiet()` resolve at once. Else
  `engine.playLetterSequence(word)`.

`isQuiet` is read when the effect runs, that is, at `START`. It is
`() => settings.getState().quietMode`, the same function Mystery gets in
`ToyScreen`.

What does not change:

- `shared/logic/round.ts` (the reducer) still emits `speakWord` or
  `spellLetters` on `START`, whatever the settings. It stays pure and free of
  settings. (Same choice as mystery-word D16.)
- `createRoundStore` is not changed. Its existing `.then(() => dispatch
  AUDIO_DONE)` runs when the skipped handler resolves, so the round goes
  `listening` → `typing` one microtask after `START`. The round never waits for
  a voice, a timer or a user action (QA-2.1). The `listening` state lasts for
  that microtask only, so no frame is drawn in it.
- `playSfx` is `engine.play`, which is already silent in quiet mode (QA-1.3).

`main.ts` replaces its two inline handlers with `createRoundAudio(...)`. That
file is the only caller, and it cannot be unit tested (it runs the app), so the
module and the tests carry the behaviour.

## 2. The LCD message

`GhostDisplay` gets an optional `getQuiet?: () => boolean` (default: never
quiet). `phaseMessage(state, quiet)` returns `TAP REPLAY TO HEAR!` for the
`listening` and `typing` phases of both Spell and Say It when `quiet` is true,
and the old text otherwise.

| Quiet | listening | typing |
|-------|-----------|--------|
| off | `LISTEN...` / `LISTEN UP!` | `SPELL IT!` / `TYPE IT!` |
| on | `TAP REPLAY TO HEAR!` | `TAP REPLAY TO HEAR!` |

The text replaces the phase message, so the LCD gets no extra row and nothing
moves (this matters for `phone-fit`). The message sits in the strip that is
already `role="status"` and `aria-live="polite"`, so a screen reader hears it.

Fit at 320 px: LCD content width is 320 − 2×8 (screen gutter) − 2×8 (shell
padding) − 2×24 (strip padding) = 240 px. The message is 19 characters at
16 px VT323 (`lcd-text--dim`), about 8 px per character with letter-spacing,
so about 150 px: one line. If a different font is used it wraps, as all LCD
text may; nothing overflows.

"Tap" is one word for a click or a key press; the Replay button's own label
stays `Replay`, and its accessible name `Replay word (Space)` tells keyboard
users about Space.

Mystery rounds have their own messages and are not touched.

## 3. Replay and Space

Unchanged. `doReplay` in `ToyScreen` never looks at quiet mode: Spell plays
the recording then the browser voice; Say It plays `playLetterSequence`
(what Say It normally plays); Mystery plays Hear it. A press is a request
(QA-3.1). The Replay button already shows in `listening` and `typing`
(QA-3.2); quiet mode does not hide it.

## 4. End of round

Nothing speaks at the end of a Spell or Say It round: `correct`, `miss` and
`reveal` are effects `sfx`, `srs` and `timer` only, and `sfx` is silent in
quiet mode. The reveal shows the word on the LCD through `getRevealLetters`
(instant under reduced motion, else one letter every 120 ms). This is already
true; the fix adds tests so it stays true (QA-4).

## 5. Quiet mode switched on or off in the middle of a round

`ToyScreen` already runs `engine.setQuiet(s.quietMode)` from its settings
subscription. It also tracks the last value it saw (`wasQuiet`).

| Moment | Quiet goes ON | Quiet goes OFF |
|--------|---------------|----------------|
| `listening`, voice playing | Voice stops (`stopVoice`). `ToyScreen` dispatches `AUDIO_DONE`, so the round is in `typing` at once (QA-5.2). The old effect resolves a moment later and its `AUDIO_DONE` is ignored by the reducer (not in `listening`). | Not possible to be waiting: a round that started in quiet mode is already in `typing`. A round that started with voice goes on playing and ends normally. |
| `typing` | Any voice from a Replay press stops. The round is untouched. | Nothing starts. The next round speaks as usual (QA-5.4). |
| feedback, reveal | Same: a voice that a press started stops; nothing else. | Nothing starts. |
| Mystery round | A playing voice (a letter clip, Hear it, the word) stops; the round goes on, and a solved round whose voice was stopped counts the voice as done. | Nothing starts. |
| idle, between rounds | Nothing to stop. | Nothing. |

After any change the LCD message is drawn again from the new setting
(QA-5.5), by calling the reveal updater, which is `GhostDisplay`'s `render`.
The round state itself is not changed except for the `AUDIO_DONE` above
(QA-5.3).

Why dispatch `AUDIO_DONE` from `ToyScreen` and not wait for the stopped effect:
the stopped effect resolves only when the engine notices (a letter sequence
notices after its 400 ms gap). The child should not wait for that. A late
`AUDIO_DONE` is safe: the reducer ignores it unless the phase is `listening`,
and a new `listening` phase cannot start within 400 ms of a typing phase,
because the shortest path (a submit, then the 2000 ms feedback timer) is
longer.

## 6. Stopping a voice (`AudioEngine.stopVoice`)

The engine could not stop a voice. Small additions:

- `#voiceSources: Set<AudioBufferSourceNodeLike>`: `#startBuffer` adds each
  source and removes it in `source.onended`. (Effects are synthesised by
  `sfx.ts` and never go through `#startBuffer`, so every tracked source is a
  voice.) `AudioBufferSourceNodeLike` gets optional `stop?` and `onended?`.
- `#voiceEpoch: number`. `#playUrl` remembers the epoch at the call and treats
  the request as stale if it changed while the file loaded. A stale request
  returns `true` (handled; the caller must not fall back to the browser voice).
- `playLetterSequence` remembers the epoch and returns at the top of each
  step, after each letter and after each gap if it changed.
- `stopVoice()`: bump `#voiceEpoch` and `#speakId` (an in-flight `speakEntry`
  returns `'none'` and stays silent), call `stop()` on each tracked source
  (inside `try`; a source that already ended may throw), clear the set, and
  call `cancelSpeech()` from `speech-fallback.ts`.
- `setQuiet(on)`: calls `stopVoice()` when `on` is true and quiet mode was off.
  A repeated `setQuiet(true)` (the settings subscription fires for every
  setting) stops nothing.

`cancelSpeech()` (new, `speech-fallback.ts`) calls `synth.cancel()` inside
`try`. The utterance's `onend` or `onerror` then resolves the pending
`speakWithFallback` promise, as the browsers do for a cancelled utterance. A
cancel that fires neither event would leave that one promise pending; the
round is not waiting on it (section 5), and a Mystery solved round has the
6 s limit of a custom word only, so this is listed as a risk, not covered.

This is simple enough to do now, as the request asked: about 25 lines in
`engine.ts` and 10 in `speech-fallback.ts`.

## 7. Not in quiet mode

`createRoundAudio` in non-quiet mode makes the same engine calls with the same
arguments as the two handlers in `main.ts` did. `GhostDisplay` without
`getQuiet`, or with it returning `false`, returns the same text as before.
`stopVoice` runs only when quiet mode turns on. Tests compare the calls and
messages (QA-7).

## 8. Correctness properties (fast-check)

| # | Property | Where |
|---|----------|-------|
| QA-P1 | With quiet mode on, for any sequence of round events (`START`, `AUDIO_DONE`, `LETTER`, `BACKSPACE`, `SUBMIT`, timers firing), the fake engine receives no voice call, and after every `START` the round reaches `typing` once the microtasks run; a correct answer then takes it to `idle` | `round-audio.test.ts` |
| QA-P2 | With quiet mode on, for any sequence of user actions (letters, submit, backspace, replay by button, replay by Space, time passing), whenever the voice-call count since the last round start is above zero, at least one replay was requested since that start | `ToyScreen.quiet.test.ts` |

"Since the last round start" is read from the round store: the count and the
replay tally both reset when the phase becomes `listening`.

## 9. Spec text that changes

- `mystery-word` MYST-8.4, MYST-17.2, design 7 note 4 and task 24(b) said
  that Spell and Say It play the voice in quiet mode and that bringing them in
  line is a separate bugfix. That sentence would now be false, so each is
  changed to say the gap was closed by this spec. The rest of those texts stays.
- `toy-core` REQ-1.3 and `voice` VOICE-9.8 were already right; the code now
  matches them. `toy-core` design (AudioEngine, quiet mode) gets one line:
  the voice the round starts by itself is the handler's job, and a voice the
  child asks for is never muted.
