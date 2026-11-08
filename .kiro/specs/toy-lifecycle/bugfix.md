# Bugfix spec: toy lifecycle (listener leak, focus ring, Spell replay)

The toy screen is now rebuilt when the pack changes and when the child returns
from the parent area. Three problems showed up because of that.

## 1. Store listeners leak on every rebuild

### Current behaviour
`ToyShell`, `GhostDisplay`, `AttemptDisplay`, `ReplayButton` and `ModeSelector`
subscribe to the round store (and `ToyShell` to the settings store) and never
unsubscribe. Each rebuild of the toy leaves the old components subscribed, so
listeners pile up and old, detached components keep re-rendering.

### Expected behaviour
Every component that subscribes or adds listeners has a `destroy()` path that
removes its store/settings subscriptions and its own DOM listeners. Calling it
twice is harmless. `mountToyScreen`'s teardown calls them, and the screen
switcher calls that teardown whenever it shows another screen. Mounting and
unmounting `ToyScreen` 5 times leaves the round-store and settings-store
listener counts unchanged.

### Fix
- New `web/src/lib/destroyable.ts` (`withDestroy`, `createDisposer`, `listen`).
- `createReplayButton`, `createModeSelector`, `createAttemptDisplay` return the
  element with a `destroy()` method added (callers that only use the element
  still work).
- `GhostDisplayHandle` and `ToyShellHandle` get `destroy()`. `ToyShell.destroy`
  also destroys the ghost, attempt display and replay button, its settings
  subscription and its three button listeners.
- `mountToyScreen` teardown also removes the splash listeners and calls
  `shellHandle.destroy()` and `modeSelector.destroy()`.
- `LetterKey` and `Keypad` only listen on their own elements (no store), so
  they are released with their DOM nodes and need no change.

## 2. Focus ring too faint on keycaps and shell

### Current behaviour
The global focus ring is a 3 px `#FF8C3A` outline. It is the same colour as the
shell highlight, so it has far less than 3:1 contrast against the orange shell
and the cream keycaps (WCAG 1.4.11, design steering rule 4).

### Expected behaviour
A two-tone ring: a dark inner ring plus a light outer ring, so one of them has
at least 3:1 on every surface. The parent screens use the same ring.

| Pair | Contrast |
|------|----------|
| `#1A0A2E` inner vs keycap `#F5E6D0` | about 14:1 |
| `#1A0A2E` inner vs shell `#E8650A` | about 5.6:1 |
| `#FFFFFF` outer vs page `#1A0A2E` | about 17:1 |
| `#FFFFFF` outer vs shell `#E8650A` | about 3.3:1 |

### Fix
`--focus-inner` / `--focus-outer` tokens; global `:focus-visible` uses a 2 px
inner outline plus a 5 px outer `box-shadow`. `.key`, `.big-btn` and
`.big-btn--file` keep their 3D side face in the same `box-shadow`. The separate
parent-panel override is removed because the global ring now matches.

## 3. Replay in Spell mode skips the recorded word

### Current behaviour
`doReplay` in Spell mode calls `speakWithFallback(word)` directly, so Replay
always uses the robot browser voice even when the recorded MP3 exists. The
round's own `speakWord` path plays the MP3 first.

### Expected behaviour
Replay tries the recorded MP3 through the engine (`playWord` returns whether it
played) and uses speech only when it did not. A custom word has no recording
(`audioUrl` is undefined), so it goes straight to speech and no URL is guessed
(SNAP-6.10). Quiet mode does not change this (REQ-5.1).

### Fix
`doReplay` (Spell branch): `played = target.audioUrl !== undefined &&
await engine.playWord(target.word)`; if not played, `speakWithFallback`.

## Type-check

`api-client.ts`: after `await readJson(res)`, TypeScript kept the earlier
narrowing of `signal.aborted` and rejected the comparison (TS2367). The check
now goes through a small `isAborted(signal)` helper, so the property is read
again after the await. No casts.

## Tests added
- `web/src/screens/ToyScreen.lifecycle.test.ts`: 5 mount/unmount cycles keep
  the round-store and settings-store listener counts unchanged; `destroy()` is
  safe to call twice; the screen switcher releases listeners when switching.
- `web/src/screens/ToyScreen.replay.test.ts`: Replay plays the MP3 and does not
  speak; speaks when `playWord` returns false; a custom word speaks without
  calling `playWord`.

## Files changed
- `.kiro/specs/toy-lifecycle/bugfix.md`
- `web/src/lib/api-client.ts`
- `web/src/lib/destroyable.ts` (new)
- `web/src/components/ReplayButton.ts`, `ModeSelector.ts`, `AttemptDisplay.ts`,
  `GhostDisplay.ts`, `ToyShell.ts`
- `web/src/screens/ToyScreen.ts`
- `web/src/styles/tokens.css`, `base.css`, `keypad.css`, `parent.css`
- `web/src/screens/ToyScreen.lifecycle.test.ts`, `ToyScreen.replay.test.ts` (new)
