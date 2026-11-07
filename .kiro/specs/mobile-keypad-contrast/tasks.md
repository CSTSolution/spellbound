# Tasks: mobile-keypad-contrast

---

- [x] **1. Write bugfix spec**
  Create `.kiro/specs/mobile-keypad-contrast/bugfix.md`, `design.md`, and
  `tasks.md` with root cause analysis, fix description, and regression-test
  plan for Bug 1 (keypad overflow) and Bug 2 (attempt contrast).

- [x] **2. Fix Bug 1 — fluid keypad layout (CSS)**
  - `web/src/styles/base.css`: add `overflow-x: hidden` to `body`.
  - `web/src/styles/keypad.css`: replace fixed `--key-size` row layout with
    `display: grid; grid-template-columns: repeat(var(--row-cols, 10), 1fr)`
    on `.keypad__row`. Update `.key` to `width: 100%` and `min-height: 44px`.
    Add `@media (min-width: 480px)` to lift min-height to 48 px. Remove
    outdated `@media (max-width: 360px)` key-size override. Update `.key--wide`
    to drop explicit width (grid cell controls it).

- [x] **3. Fix Bug 1 — wire `--row-cols` from Keypad.ts**
  - `web/src/components/Keypad.ts`: call
    `rowEl.style.setProperty('--row-cols', String(row.length))` for each row,
    and `bottomRow.style.setProperty('--row-cols', '2')` for the last row.

- [x] **4. Fix Bug 2 — move AttemptDisplay inside LCD strip**
  - `web/src/components/GhostDisplay.ts`: add optional `attemptEl: HTMLElement`
    to `GhostDisplayOptions`; append it as last child of `root` (`.lcd-strip`).
  - `web/src/components/ToyShell.ts`: create `attemptDisplay` before
    `createGhostDisplay`, pass it as `attemptEl`, remove the standalone append.

- [x] **5. Fix task 30 — shell icon button contrast**
  - `web/src/styles/shell.css`: change `.shell-icon-btn` rest state background
    to `var(--shell-base)` and colour to `#1A0A2E`.

- [x] **6. Add regression tests**
  - `web/src/components/AttemptDisplay.test.ts`: add test asserting that
    `.lcd-attempt` is a descendant of `.lcd-strip` when mounted via `ToyShell`.
  - `web/src/components/Keypad.test.ts`: add test asserting that each
    `.keypad__row` has a `--row-cols` custom property set.

- [x] **7. Mark toy-core task 30 complete**
  Update `.kiro/specs/toy-core/tasks.md` task 30 checkbox to `[x]`.
