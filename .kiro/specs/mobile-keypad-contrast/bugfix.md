# Bugfix spec: mobile-keypad-contrast

Two visual bugs found during browser review (see KIRO-LOG.md, "Open issues",
items 1 and 2).

---

## Bug 1 — Keypad overflows shell on narrow viewports

### Current behaviour
At a 375 px wide viewport the `.keypad` is wider than `.toy-shell`, causing
Q, P, A, and L (the outermost keys on rows 1 and 2) to be clipped. The page
gains a horizontal scrollbar.

### Expected behaviour
- The entire keypad fits inside the orange shell at every viewport ≥ 320 px.
- Keys remain ≥ 44 px tall (WCAG minimum touch target).
- Keys on the on-screen keypad remain ≥ 48 px tall on viewports ≥ 480 px.
- No horizontal scrollbar at any width from 320 px upward.
- The chunky 3-D key look is preserved on wider screens; keys may be slightly
  smaller on the narrowest screens but must never look flat or spindly.

### Reproduction steps
1. Open the app in a browser.
2. Open DevTools and set the viewport width to 375 px (e.g. iPhone SE).
3. Observe that the top row of the keypad extends beyond the orange shell on
   both sides, and Q and P are cut off.
4. Scroll the page horizontally — it scrolls.

### Root cause
`--key-size` is fixed at `3rem` (48 px), and `--space-xs` (0.25 rem) gap is
applied uniformly. The top QWERTY row has 10 keys:
  `10 × 48px + 9 × 4px = 516px`
But `.toy-shell` has `max-width: 480px` and
`padding: var(--space-lg)` (1.5 rem each side → 48 px total), leaving only
432 px for the keypad. The `@media (max-width: 360px)` rule in `keypad.css`
lowers the key size to `2.6rem` but does nothing for the 361 px–479 px range
where the overflow still occurs.
Additionally, `body { overflow: hidden }` in `base.css` hides vertical
overflow but not horizontal overflow triggered by content wider than the
viewport.

### Fix
Replace the fixed `--key-size` + uniform `--space-xs` gap with a fluid CSS
layout using `grid` with `fr` units (or `clamp()`) so each row divides the
available width evenly. The shell's horizontal padding is kept, keys scale
with the shell width. The fix is CSS-only; no TypeScript changes needed.

Specific changes:
- Add `overflow-x: hidden` to `body` in `base.css` to prevent any horizontal
  scroll regardless of layout.
- Rewrite `.keypad__row` to `display: grid; grid-template-columns: repeat(N, 1fr)`
  where N is the number of keys in that row. Row widths are set via a
  `--row-cols` custom property on each row element, written by `Keypad.ts`.
- Replace `min-width: 3rem` / `min-height: 3rem` hard minimums with
  `min-height: 44px` (WCAG) and let width be `100%` of the grid cell.
- Keep `min-width: 48px` for wider screens via a `clamp()` or `@media`.
- Drop the existing `@media (max-width: 360px)` key-size override in favour
  of the fluid grid.

---

## Bug 2 — `.lcd-attempt` has insufficient contrast (light green on orange)

### Current behaviour
`AttemptDisplay` renders as a `div.lcd-text.lcd-attempt` that is appended
**after** `.lcd-strip` (the black LCD panel) inside `.toy-shell`. This means
the element sits on the orange shell background (`#E8650A`). The text colour
is `--lcd-text` (`#6EFF6E` — bright green). Green on orange does not meet
WCAG AA (4.5:1).

### Expected behaviour
The typed attempt is displayed **inside** the LCD strip (`.lcd-strip`, black
background `#0A0A0A`). The existing `--lcd-text` colour (`#6EFF6E`) on
`#0A0A0A` achieves a contrast ratio of approximately 10.5:1, well above the
4.5:1 AA threshold.

### Reproduction steps
1. Open the app and start a round.
2. Type one or two letters.
3. Observe the typed characters appear below the black LCD panel, sitting
   directly on the orange shell.
4. Run a contrast checker: `#6EFF6E` on `#E8650A` ≈ 2.3:1 — fails AA.

### Root cause
`ToyShell.ts` appends the components in this order:
  `settingsRow → ghostHandle.element (= .lcd-strip) → attemptDisplay → replayBtn → keypad`
`AttemptDisplay` creates its own root `div.lcd-text.lcd-attempt` and is
placed as a sibling of `.lcd-strip`, not a child.

### Fix
Move `AttemptDisplay` **inside** `.lcd-strip` (the `GhostDisplay` root
element). `GhostDisplay.ts` already has a `revealEl` div inside the strip;
`AttemptDisplay` should become another child of the same strip, rendered
below the ghost message. The attempt element stays `aria-live="polite"` so
screen readers still announce it.

Specific changes:
- `GhostDisplay.ts`: accept an optional `attemptEl: HTMLElement` in its
  options and append it as the last child of `.lcd-strip`. The attempt
  element is created by `AttemptDisplay.ts` and passed in.
- `ToyShell.ts`: create `attemptDisplay` first, then pass it to
  `createGhostDisplay({ …, attemptEl: attemptDisplay })`, and remove the
  separate `shell.append(…, attemptDisplay, …)` call.
- `AttemptDisplay.ts`: no structural change; the element gains its contrast
  automatically from being inside the black LCD panel.

---

## Task 30 — Verify contrast and target sizes (toy-core tasks.md)

### Audit results

| Element | Foreground | Background | Ratio | WCAG AA |
|---------|-----------|-----------|-------|---------|
| LCD text (`.lcd-text`) | `#6EFF6E` | `#0A0A0A` | ~10.5:1 | ✅ Pass |
| LCD text dim (`.lcd-text--dim`) | `#3A8A3A` | `#0A0A0A` | ~4.7:1 | ✅ Pass |
| Key text (`.key-text` `#2A1A0A`) | `#2A1A0A` | `#F5E6D0` | ~13.5:1 | ✅ Pass |
| Mode btn active (`.lcd-text` on `#1A0A2E`) | `#6EFF6E` | `#1A0A2E` | ~8.9:1 | ✅ Pass |
| Shell icon btn text on `#C4500A` | `#F5E6D0` | `#C4500A` | ~3.6:1 | ❌ Fail |
| Splash prompt text | `rgba(255,255,255,0.7)` ≈`#B3B3B3` on `#1A0A2E` | ~5.1:1 | ✅ Pass |

The one failure is the icon on `.shell-icon-btn` (rest state: `#F5E6D0`
keycap face on `#C4500A` shadow background). Fix: raise the icon button
rest background to `--shell-base` (`#E8650A`) and use `#1A0A2E` for the
icon colour, giving ~10:1 contrast.

Touch target audit: all interactive elements already have `min-height: 44px`.
`.key--letter` has `min-width: 3rem` (48 px) which satisfies the 48 px keypad
key requirement. No size fixes needed beyond the fluid layout fix in Bug 1.

---

## Regression tests

New happy-dom tests in `web/src/components/AttemptDisplay.test.ts`:

1. **Attempt is a descendant of `.lcd-strip`**: after mounting `ToyShell`,
   query `toyShell.querySelector('.lcd-strip .lcd-attempt')` — must not be
   `null`.
2. **Keypad uses fluid layout**: the first `.keypad__row` element has a
   `--row-cols` CSS custom property set on it (written by `Keypad.ts`),
   confirming the fluid grid is active.

These tests must pass without network or audio calls.
