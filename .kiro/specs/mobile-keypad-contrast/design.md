# Design: mobile-keypad-contrast

Supplements `.kiro/steering/design.md` for this specific bugfix.

---

## Fluid keypad layout

### Goal
The keypad must fit inside the orange shell from 320 px up with no horizontal
overflow and with every key meeting the WCAG 44 px minimum touch target.

### Layout scheme

Each `.keypad__row` becomes a CSS Grid container with N equal columns:

```css
.keypad__row {
  display: grid;
  grid-template-columns: repeat(var(--row-cols, 10), 1fr);
  gap: clamp(2px, 0.5vw, 4px);
  width: 100%;
}
```

`--row-cols` is set inline by `Keypad.ts` on each row element so the CSS does
not need to know the QWERTY row lengths:

```ts
rowEl.style.setProperty('--row-cols', String(row.length));
```

Each `.key` inside a row becomes:

```css
.key {
  width: 100%;          /* fills the 1fr cell */
  min-height: 44px;     /* WCAG AA minimum */
  /* min-width removed — grid cell controls width */
}
```

On viewports ≥ 480 px the key height is bumped to 48 px via:

```css
@media (min-width: 480px) {
  .key { min-height: 48px; }
}
```

### Shell overflow guard

`body` in `base.css` gains `overflow-x: hidden` so any accidental overflow
never causes a horizontal scrollbar regardless of future layout changes.

### Wide-key row (backspace + submit)

The bottom row has 2 keys in a 2-column grid (`--row-cols: 2`). Both keys fill
their cell (`width: 100%`), so they each take ≈50 % of the keypad width. The
`.key--wide` class is kept but its explicit `width` override is removed; it
now only provides any remaining style differences (e.g. icon font size).

---

## Attempt display inside the LCD strip

### Goal
The typed attempt must have 4.5:1 contrast (WCAG AA). The existing
`--lcd-text` colour `#6EFF6E` on the LCD black `#0A0A0A` gives ≈10.5:1 —
well above AA — so moving the attempt element inside the strip is sufficient.

### Structure

Before (incorrect):
```
.toy-shell
  .lcd-strip           ← black panel
    .ghost-wrapper
    .lcd-text--dim     (phase message)
    .lcd-text          (reveal word)
  .lcd-attempt         ← ⚠️ sits on orange shell
  .replay-btn
  .keypad
```

After (correct):
```
.toy-shell
  .lcd-strip           ← black panel
    .ghost-wrapper
    .lcd-text--dim     (phase message)
    .lcd-text          (reveal word)
    .lcd-attempt       ← ✅ inside LCD, black bg, AA contrast
  .replay-btn
  .keypad
```

The `lcd-attempt` element retains `role="status"` and `aria-live="polite"`.
The `.lcd-strip` already has `role="status"` + `aria-live="polite"` as well;
having two live regions is acceptable — the attempt region announces each
letter addition while the main strip announces phase changes.

---

## Shell icon button contrast fix

### Current (failing)
`.shell-icon-btn` rest state: icon colour `--key-face` (`#F5E6D0`) on
background `--shell-shadow` (`#C4500A`) → ≈3.6:1 (fails AA).

### Fix
Change rest background to `--shell-base` (`#E8650A`) and icon colour to
`#1A0A2E` (dark purple). Contrast: `#1A0A2E` on `#E8650A` ≈ 10:1 → passes AA.

```css
.shell-icon-btn {
  background: var(--shell-base);
  color: #1A0A2E;
}
```

Active/pressed state retains its existing override.
