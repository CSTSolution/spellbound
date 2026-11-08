# Bugfix spec: the parent gate does not guard the grown-ups area

## Current behaviour

Tapping "Grown-ups" on the toy screen opens the grown-ups area at once. The
press-and-hold parent gate (`web/src/components/ParentGate.ts`) only guards
"Snap a list" (`SnapListScreen.showGate`, SNAP-1.2). A young child who taps
"Grown-ups" therefore reaches "Delete" for custom lists and "Reset progress"
(parent-view), each protected only by a `window.confirm` that a child can tap
through.

## Expected behaviour

The parent gate is shown once when entering the grown-ups area, before any of
its content (Snap a list, Progress, Your lists) is created.

- Passing the gate shows the area.
- "Back to the toy" on the gate returns to the toy.
- Inside the area, "Snap a list" opens the capture screen directly (no second
  gate).
- Leaving the grown-ups area resets the gate, so the next visit asks again.
  SNAP-1.7 stays true: the state is in memory only and the gate is a speed
  bump, not a security control.
- Keyboard hold, the sum alternative, 48 px targets and reduced motion are
  unchanged, because the same `ParentGate` component is reused.

## Reproduction steps

1. Open the app. The toy screen is shown.
2. Tap "Grown-ups".
3. The area opens with Progress, "Reset progress", "Delete" and "Snap a
   list" and no gate.

## Root cause

The gate was built as the first stage of `SnapListScreen` (task 31), when
"Snap a list" was the only content of the parent area. `ParentScreen` was
added later with Delete, and parent-view then added Progress and Reset
progress, but none of them was placed behind the gate. SNAP-1.2 was worded as
"WHEN the parent opens Snap a list", which encoded the gap.

## Fix

1. `ParentScreen` shows `ParentGate` first. `showGate()` creates only the gate
   and a "Back to the toy" button (`onBack`). `onPass` calls `showHome()`,
   which creates the Progress section, the lists and "Snap a list". Nothing
   else is created and no progress is loaded before the gate is passed.
2. `ParentScreen` gets a required `reducedMotion: () => boolean` dep and
   optional `now` and `random` deps (for tests). They are passed to the gate.
3. `SnapListScreen` loses its gate stage and opens on the capture screen. Its
   `reducedMotion` and `now` deps are removed.
4. The gate handle is destroyed on pass and in the `ParentScreen` teardown, so
   a hold in progress leaves no interval behind.
5. `main.ts` passes `reducedMotion` to `mountParentScreen` and no longer to
   `mountSnapListScreen`.
6. Specs: SNAP-1.2 and SNAP-1.7 (snap-a-list requirements) and the flow in
   design 4.3 now say the gate guards the whole area; parent-view notes
   updated.

No change to `ParentGate.ts` behaviour, `parent-gate.ts` or the server.

## Regression tests

| Test | Where | Verifies |
|------|-------|----------|
| Entry shows only the gate; no Progress, Your lists, Snap a list or Delete; `loadPack` and `mountSnap` not called | `ParentScreen.test.ts` | SNAP-1.2 |
| An early release does not pass | `ParentScreen.test.ts` | SNAP-1.3 in the area |
| Passing shows Progress, Your lists, Snap a list and loads progress | `ParentScreen.test.ts` | Pass path |
| Snap a list after passing mounts capture; no gate, also after coming back | `ParentScreen.test.ts` | No second gate |
| "Back to the toy" on the gate calls `onBack` | `ParentScreen.test.ts` | Gate exit |
| Teardown then mounting again shows the gate | `ParentScreen.test.ts` | SNAP-1.7 |
| Teardown during a hold leaves `vi.getTimerCount() === 0` | `ParentScreen.test.ts` | No leaked timers |
| `SnapListScreen` opens on capture with no gate | `SnapListScreen.test.ts` | Gate moved out |

Existing `SnapListScreen` and `dom-safety` tests that passed the gate inside
Snap a list were updated.

## Files changed

- `.kiro/specs/grown-ups-gate/bugfix.md` — this document
- `.kiro/specs/snap-a-list/requirements.md` — SNAP-1.2, SNAP-1.7, SNAP-1.8
- `.kiro/specs/snap-a-list/design.md` — flow 4.3, ParentScreen line
- `.kiro/specs/snap-a-list/tasks.md` — note on task 31
- `.kiro/specs/parent-view/requirements.md`, `design.md`, `tasks.md` — gate notes
- `web/src/screens/ParentScreen.ts`, `SnapListScreen.ts`, `web/src/main.ts`
- `web/src/screens/ParentScreen.test.ts`, `SnapListScreen.test.ts`,
  `web/src/components/dom-safety.test.ts`
