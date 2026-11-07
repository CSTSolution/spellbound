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

---

## Phase 2 — Alphabetical layout redesign

- [x] **8. Switch Keypad.ts from QWERTY to A–Z layout**
  Replace `ROWS` constant with alphabetical rows:
  `['A','B','C','D','E','F','G']`, `['H','I','J','K','L','M','N']`,
  `['O','P','Q','R','S','T','U']`, `['V','W','X','Y','Z']`.
  `--row-cols` is still set per row; bottom action row stays 2.
  Update CSS default fallback from `10` to `7`.

- [x] **9. Update Keypad regression tests**
  In `web/src/components/Keypad.test.ts`:
  - Update "QWERTY rows 1, 2, 3" test → "A–Z rows" with expected sizes
    `[7, 7, 7, 5]` for letter rows.
  - Add a test that keys appear in strict A–Z order when iterated left-to-right,
    top-to-bottom across all letter rows.
  - Update bottom-row `--row-cols: 2` test (already passes, leave in place).

---

## Phase 3 — Narrow-viewport key-width fix

- [x] **10. Reduce shell padding and page gutter on narrow screens (CSS)**
  `web/src/styles/shell.css`: add `@media (max-width: 420px)` block that sets
  `.toy-screen` `padding-left/right` to `8px` and `.toy-shell`
  `padding-left/right` to `var(--space-sm)` (8 px). No other shell properties
  are changed.

- [x] **11. Tighten keypad gaps on narrow screens (CSS)**
  `web/src/styles/keypad.css`: add `@media (max-width: 420px)` block that sets
  `.keypad { gap: 4px }` and `.keypad__row { gap: 4px }`.

- [x] **12. Add 6-column narrow mode to Keypad.ts**
  `web/src/components/Keypad.ts`:
  - Add `ROWS_NARROW` constant: rows of 6 for A–X, then `['Y','Z']` (2 keys).
  - At the top of `createKeypad`, check
    `window.matchMedia('(max-width: 359px)').matches` and select
    `rows = isNarrow ? ROWS_NARROW : ROWS`.
  - Set `--row-cols` per row as before (`String(row.length)`).
  - Update JSDoc comment to document both layouts.

- [x] **13. Add 6-column regression test to Keypad.test.ts**
  `web/src/components/Keypad.test.ts`:
  - Add a `describe` block that mocks `window.matchMedia` to return `matches: true`
    for `(max-width: 359px)`.
  - Verify that the resulting keypad has 6 letter rows (not 4), that the first
    5 rows have `--row-cols` of `6`, `6`, `6`, `6`, `2` (Y-Z row), and that
    all 26 letters still appear in A–Z order.
  - Restore the original `matchMedia` mock after each test.
