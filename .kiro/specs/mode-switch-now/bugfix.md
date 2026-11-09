# Bugfix spec: a mode tap does not switch the screen

This spec changes `toy-core` REQ-9.1, REQ-9.2 and round property P5, and
`mystery-word` MYST-11.1, MYST-11.3 and MYST-11.4. Each of those now says so.

## Current behaviour

A mode button lights as soon as it is tapped, but the toy keeps playing the
old mode until the word ends (`toy-core` REQ-9.2, `mystery-word` MYST-11.3).
The choice waits in `pendingMode`. A child who taps Mystery during a Spell
word sees the button change, the LCD still says `SPELL IT!`, and nothing else
happens. It looks broken. Mystery has the same problem the other way round:
the round store is idle during a Mystery round, so a tap there only stores the
mode and the ghost round goes on.

## Expected behaviour

Decided by Son. Numbers are used in the tests.

| # | Rule |
|---|------|
| MS-1 | While a word is being heard or typed, a tap on a different mode switches at once. That is the round phases `listening`, `typing` and `feedback-miss` (the short "try again" moment), and Mystery while it is `guessing`. |
| MS-2 | Spell to Say It, and Say It to Spell: keep the SAME word. Restart it in the new mode: typed letters cleared, misses back to 0, and the new mode's audio plays (the word, or the letters). |
| MS-3 | Into Mystery from Spell or Say It: drop the current word and start a Mystery round straight away, with a word from the bag as usual. |
| MS-4 | From Mystery into Spell or Say It: drop the Mystery round and start a round chosen by the practice engine as usual. |
| MS-5 | Once the outcome is showing (`feedback-correct`, `reveal`, and Mystery `solved` or the word-revealed ending), let it finish (about 2 seconds). The tap waits as the chosen mode and applies at the next word, as before. |
| MS-6 | Tapping the mode that is already shown as pressed does nothing at all: no restart, no sound, no state change. |
| MS-7 | A dropped word is not a result. It records nothing: no `srs` effect, no card change, no "practised" mark. A miss made before the switch is forgotten unless the round already recorded it. Mystery still never touches the practice engine (MYST-10). |
| MS-8 | Audio of the old round stops and never crosses into the new one. A late finish of an old clip does not move the new round from `listening` to `typing` and does not play over it. A late `/api/say` result for a custom word does not play after a switch. Mystery's letter and word audio stop on the way out. |
| MS-9 | Timers of the old round (`feedback-miss`, Mystery's hold and reveal steps) never fire into the new one. |
| MS-10 | After any switch exactly one new round is running: never zero, never two. Fast repeated tapping over all three buttons, ending on any button, leaves one round in the mode shown as pressed, with no stuck state and no timer left over. A tap before the splash is dismissed only chooses the mode for the first round. |
| MS-11 | Quiet mode: a switch never plays the voice by itself (`quiet-autoplay`). The LCD shows the quiet hint and Replay still works. |
| MS-12 | Reveal letters, the no-voice hint (`WORD: ...`), Replay and Hear it show the right thing for the new round straight after a switch. |
| MS-13 | Changing pack, leaving for the grown-ups area and coming back behave as before, and the chosen mode stays (MYST-11.5). |
| MS-14 | The keypad does not move and no key gets smaller (MYST-18). No layout is added. |
| MS-15 | When the toy screen closes (a pack change, or Grown-ups opening), its teardown stops the voice (`engine.stopVoice()`) before the next screen mounts. Nothing of the old screen is heard after that: not the rest of a Say It letter sequence, not a late word clip, not a late `/api/say` result. The stop never cuts off the new screen's first word. |

## Reproduction steps

1. Open the app, dismiss the splash, wait for the word (Spell, `SPELL IT!`).
2. Tap Mystery. The button lights; the LCD still says `SPELL IT!`.
3. Type the word and press Enter: only then does Mystery start.

## Root cause

`SET_MODE` in `shared/logic/round.ts` queues the mode in `pendingMode` in every
phase but `idle`, by design (REQ-9.2). `START` reads it. `ToyScreen` reads
`pendingMode ?? mode` only in `startNextRound`, which runs when a round ends.
`ModeSelector` shows `pendingMode ?? mode`, so the button moves before the
game does.

Switching now exposes four things that were safe only because nothing was ever
cut short:

1. `web/src/store/round.ts` turns any finished speech into `AUDIO_DONE` with no
   check of which round the speech belonged to. A clip of a dropped word that
   ends late would move the new round from `listening` to `typing`.
2. `AudioEngine` can stop its voice (`stopVoice`, from `quiet-autoplay`), but
   nothing calls it when a round is dropped. A late `/api/say` result or the
   rest of a letter sequence would play over the new round.
3. The Mystery reducer has no event that ends a round without finishing it.
4. The round store is idle during a Mystery round, so the round reducer cannot
   see that a Mystery round must be dropped. The owner of that case must be
   `ToyScreen`.

## Fix

Rules stay in the pure reducers where they can; `ToyScreen` is the one owner of
the case that needs both stores; `ModeSelector` stays simple.

1. `shared/logic/round.ts`: `RoundEffect` gets `{ type: 'drop' }` ("forget the
   old round: cancel its timers, ignore its audio, stop the voice").
   `SET_MODE` becomes:
   - the mode that is already shown (`pendingMode ?? mode`): no change, same
     state object, no effects (MS-6);
   - `idle`: applied at once, as before;
   - `feedback-correct` and `reveal`: queued in `pendingMode`, as before (MS-5);
   - `listening`, `typing`, `feedback-miss` to Spell or Say It: the same
     target, `listening`, empty attempt, 0 misses, new mode, `pendingMode`
     null; effects `drop` then `speakWord` or `spellLetters` (MS-2);
   - `listening`, `typing`, `feedback-miss` to Mystery: `idle`, no target,
     `mode` 'mystery', effects `drop` (MS-3). The `idle` makes `ToyScreen` start
     the next round through its existing path, which reads `mode` and starts
     Mystery with a word from the bag.
   None of these emits `srs` (MS-7).
2. `shared/logic/mystery.ts`: new event `CANCEL`. In `guessing` it returns
   `INITIAL_MYSTERY_STATE` and the effect `{ type: 'drop' }`; in every other
   phase it changes nothing (MS-5). It is not a finished round: no gate, no
   voice of the word.
3. `shared/logic/mode-switch.ts` (new, pure): `planModeSwitch(round,
   mysteryPhase, mode)` returns `'ignore'` (MS-6), `'drop-mystery'` (Mystery is
   `guessing`) or `'round'` (let the round reducer decide). It keeps the rule
   out of the DOM code and can be tested for every pair.
4. `web/src/store/round.ts`: an `epoch` counter. `START` and every `drop` add
   one. Each `speakWord` and `spellLetters` effect remembers the epoch it ran
   in, and its `AUDIO_DONE` is sent only if the epoch is the same (MS-8). A
   `drop` effect is run BEFORE listeners are told, because a listener may start
   the next round and the drop must not cancel that round's timers or voice. It
   cancels all timers and calls the new optional handler `stopVoice`.
5. `web/src/store/mystery.ts`: handles `drop` the same way: cancel all timers,
   add one to `roundId` (a late voice result is ignored, MYST-7.4), call the
   optional `stopVoice` handler, all before listeners are told.
6. `web/src/main.ts` and `ToyScreen`: `stopVoice: () => engine.stopVoice()` for
   both stores. `engine.stopVoice` also ends a `/api/say` request still
   loading (it bumps the latest-wins token) and the rest of a letter sequence.
7. `web/src/components/ModeSelector.ts`: takes `onSelect(mode)` and no longer
   dispatches by itself. It still shows `pendingMode ?? mode`.
8. `web/src/screens/ToyScreen.ts` owns `selectMode(mode)`:
   - `planModeSwitch` says `ignore`: nothing;
   - `drop-mystery`: `SET_MODE` on the (idle) round store, which applies at
     once, then `CANCEL` on Mystery. The Mystery subscriber sees the round go
     from active to `idle` and calls `startNextRound`, which starts exactly one
     round with the practice engine. The same single path as a round that ends;
   - `round`: `SET_MODE` on the round store. A switch to Mystery makes the round
     store go `idle`, and `onStoreChange` starts the Mystery round;
   - nothing is running after the first round has begun (an empty bag, or a pack
     with no playable Mystery word): `SET_MODE`, then `startNextRound`, so a tap
     can never leave the toy with no round.
   `startNextRound` also clears the reveal letters before a Mystery round.

No layout, CSS or key size changes (MS-14).

### MS-15: the voice keeps talking when the toy screen closes

An older bug, found in the same hand check. Measured:

- Changing pack during Say It's letters plays both letter sequences at once:
  the clips start 200 ms apart instead of 400 ms.
- Opening Grown-ups during Say It's letters lets the letters carry on over the
  "Grown-ups only" screen.

Root cause: the teardown returned by `mountToyScreen` removes listeners and
timers, but never stops the voice. `AudioEngine` is one shared object, so its
clips outlive the screen that started them.

Fix: `teardown()` in `web/src/screens/ToyScreen.ts` calls `engine.stopVoice()`.
Order, checked in `web/src/main.ts`: `switcher.show(mount)` calls `clear()`
first, which runs the old teardown, and only then calls `mount` for the next
screen. So the old voice is stopped before the new screen exists. The new
screen's first word cannot be cut off, because it starts later still: after
the splash is dismissed, or (with no splash) after `practice.loadPack` has
resolved in a later microtask. `stopVoice` bumps the engine's voice epoch, so
it only affects audio started before it. The call is made once, on the first
teardown only (`tornDown` guard), and `ToyScreen` is the only place that
needs it: `main.ts` and the screen switcher do not change.

## Regression tests

| Test | Where | Verifies |
|------|-------|----------|
| Teardown calls `engine.stopVoice()` once, even if called twice; a mount with the same engine afterwards is not stopped | `web/src/screens/ToyScreen.test.ts` | MS-15 |
| `SET_MODE` for every phase and every mode pair | `shared/logic/round.test.ts` | MS-1 to MS-6 |
| Property: random events mixed with mode taps: shown mode matches the running round, attempt valid, no `srs` from a drop | `shared/logic/round.test.ts` | MS-1, MS-7, MS-10 |
| `CANCEL` in every Mystery phase; property: never emits an effect other than `drop` | `shared/logic/mystery.test.ts` | MS-3, MS-4, MS-5 |
| `planModeSwitch` for every phase and every mode | `shared/logic/mode-switch.test.ts` | MS-6, MS-10 |
| A late `AUDIO_DONE` from a dropped round does not advance the new one; `drop` cancels timers and calls `stopVoice` before listeners | `web/src/store/round.test.ts` | MS-8, MS-9 |
| `CANCEL` cancels timers, ignores a late voice, calls `stopVoice` | `web/src/store/mystery.test.ts` | MS-8, MS-9 |
| `ModeSelector` calls `onSelect` and shows `pendingMode ?? mode` | `web/src/components/ModeSelector.test.ts` | MS-6, MS-12 |
| Exactly one round after each switch; nothing recorded; quiet stays silent; rapid tapping leaves one round; before the splash; outcome waits | `web/src/screens/ToyScreen.switch.test.ts` | MS-1 to MS-12 |
| Old tests that asserted "applies at the next round" mid-word | `web/src/screens/ToyScreen.mystery.test.ts`, `web/src/components/ModeSelector.test.ts`, `shared/logic/round.test.ts` | updated, see `tasks.md` |

## Files changed

See `tasks.md`.
