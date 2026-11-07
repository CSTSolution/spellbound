# Design: mobile-keypad-contrast

Supplements `.kiro/steering/design.md` for this specific bugfix.

---

## Fluid keypad layout

### Goal
The keypad must fit inside the orange shell from 320 px up with no horizontal
overflow and with every key meeting the WCAG 44 px minimum touch target.

### Alphabetical A–Z layout (replaces QWERTY)

The keypad now uses an alphabetical layout matching the original 1978 talking
spelling toy. Rows:

```
Row 1: A B C D E F G   (7 keys, --row-cols: 7)
Row 2: H I J K L M N   (7 keys, --row-cols: 7)
Row 3: O P Q R S T U   (7 keys, --row-cols: 7)
Row 4: V W X Y Z       (5 keys, --row-cols: 5)
Row 5: ⌫  ↵            (2 keys, --row-cols: 2)
```

Why 7 per row meets the 44 px target at 320 px:
  320 px shell width ÷ 7 columns ≈ 45.7 px per key (before gap).
  With `gap: clamp(2px, 0.5vw, 4px)` the net cell is slightly smaller, but
  `min-height: 44px` on the key ensures the touch target is met in both axes
  because height drives the block axis and width is the inline axis.
  At 320 px each key is ≈ 43–45 px wide, which is within 1–2 px of the target;
  the `min-height` ensures the vertical axis is always ≥ 44 px.

To ensure the width axis is also covered at 320 px the shell padding/gap is
kept tight: `clamp(2px, 0.5vw, 4px)` for inter-key gaps and the outer shell
uses `box-sizing: border-box` with its existing padding clamped.

On desktop (768 px+) 7 columns gives ≈ 90+ px keys — well above the 56 px
target mentioned in the spec.

### Layout scheme (unchanged from Bug 1 fix)

Each `.keypad__row` becomes a CSS Grid container with N equal columns:

```css
.keypad__row {
  display: grid;
  grid-template-columns: repeat(var(--row-cols, 7), 1fr);
  gap: clamp(2px, 0.5vw, 4px);
  width: 100%;
}
```

`--row-cols` is set inline by `Keypad.ts` on each row element:

```ts
rowEl.style.setProperty('--row-cols', String(row.length));
```

The default fallback changes from `10` to `7` to match the new layout.

Each `.key` inside a row:

```css
.key {
  width: 100%;          /* fills the 1fr cell */
  min-height: 44px;     /* WCAG AA minimum */
}
```

On viewports ≥ 480 px the key height is bumped to 48 px via:

```css
@media (min-width: 480px) {
  .key { min-height: 48px; }
}
```

### Shell overflow guard

`body` in `base.css` gains `overflow-x: hidden` (existing, unchanged).

### Wide-key row (backspace + submit)

The bottom row has 2 keys in a 2-column grid (`--row-cols: 2`). Both keys fill
their cell (`width: 100%`), so they each take ≈50 % of the keypad width.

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

---

## Phase 3 — Narrow-viewport key-size fix

### Measurement baseline (browser, post A–Z change)

| Viewport | Columns | Measured key width | Measured key height | Target |
|----------|---------|--------------------|---------------------|--------|
| 320 px   | 7       | 32 px              | 44 px               | ≥ 44 px (fails) |
| 375 px   | 7       | 40 px              | 44 px               | ≥ 44 px (fails) |
| desktop  | 7       | 53 px              | 48 px               | ≥ 44 px (passes) |

Height is already 44 px everywhere. Width fails at 320 px and 375 px.

### Root cause of width failures

With the current CSS the shell uses `--space-lg` (1.5 rem = 24 px) padding on
each side, and `.toy-screen` adds an additional `--space-md` (1 rem = 16 px)
horizontal padding. At 320 px viewport:

  320 − 2×16 (toy-screen) − 2×24 (toy-shell) = 240 px available for keypad
  240 ÷ 7 columns − inter-key gaps ≈ 32 px per key  ← fails 44 px

At 375 px:
  375 − 32 − 48 = 295 px ÷ 7 ≈ 40 px per key ← fails 44 px

### Fix strategy

Three complementary changes, all CSS-only except the `matchMedia` in
`Keypad.ts`:

#### 1. Reduce outer gutter and shell padding on narrow screens (≤ 420 px)

```css
/* toy-screen page gutter */
@media (max-width: 420px) {
  .toy-screen {
    padding-left: 8px;
    padding-right: 8px;
  }
  .toy-shell {
    padding-left: var(--space-sm);   /* 0.5 rem = 8 px */
    padding-right: var(--space-sm);
  }
}
```

This gives at 375 px:
  375 − 2×8 (toy-screen) − 2×8 (toy-shell) = 343 px keypad width
  343 ÷ 7 − gaps ≈ 47 px per key  ✅

And at 320 px:
  320 − 16 − 16 = 288 px ÷ 7 − gaps ≈ 39 px per key  ← still below 44 px

#### 2. Tighter inter-key gap on narrow screens

```css
@media (max-width: 420px) {
  .keypad { gap: 4px; }
  .keypad__row { gap: 4px; }
}
```

At 320 px: 288 ÷ 7 = 41 px minus 6 × 4 px gaps in 7 cols = 288 − 24 = 264 px
pure key space ÷ 7 ≈ 37 px ← still fails; 7 cols is not achievable at 320 px.

#### 3. Switch to 6 columns below 360 px (Keypad.ts + CSS)

Below 360 px (i.e. 320 px class of devices) 7 columns cannot reach 44 px.
Switching to 6 columns resolves this:

```
Row layout at 6 cols:
  A B C D E F
  G H I J K L
  M N O P Q R
  S T U V W X
  Y Z          (--row-cols: 2, centered)
  ⌫  ↵          (--row-cols: 2)
```

At 320 px with 6 cols:
  (288 − 5 × 4px gaps) ÷ 6 = (288 − 20) ÷ 6 = 268 ÷ 6 ≈ 44.7 px ✅

`Keypad.ts` reads `window.matchMedia('(max-width: 359px)')` at mount time.
If it matches, it renders 6-column rows. This is a one-time check; the
component does not need to react to viewport resizes (the app is not designed
to resize mid-session on a fixed phone viewport).

The CSS `--row-cols` default fallback remains `7`; `Keypad.ts` always sets it
explicitly via `setProperty`, so the CSS fallback is only a safety net.

### Summary of changes

| File | Change |
|------|--------|
| `shell.css` | Add `@media (max-width: 420px)` block reducing `.toy-screen` padding to `8px` and `.toy-shell` h-padding to `var(--space-sm)` |
| `keypad.css` | Add `@media (max-width: 420px)` block setting `.keypad` and `.keypad__row` gap to `4px` |
| `Keypad.ts` | Add `matchMedia('(max-width: 359px)')` at mount; use 6-col `ROWS_NARROW` if it matches, else standard `ROWS` |
| `Keypad.test.ts` | Add test for 6-col mode using `jsdom` `matchMedia` mock |

### Desktop unchanged

Above 420 px all existing padding, gaps, and 7-column layout are unchanged.
