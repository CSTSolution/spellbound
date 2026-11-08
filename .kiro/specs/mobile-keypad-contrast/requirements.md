# Requirements: mobile-keypad-contrast

Supplements `toy-core` requirements for the keypad layout redesign.

> Note (`phone-fit`): up to 479 px wide the rows below are flowed by CSS into one
> grid, so ⌫ and ↵ share the last row with the last letters (V W X Y Z ⌫ ↵ at
> 7 columns; Y Z ⌫ ↵ at 6). The key order, the DOM rows, `--row-cols`, the
> 6-column switch below 360 px and every key size are unchanged. At 360 px the
> keys are now 44.6 px wide (the page gutter is 4 px). See `.kiro/specs/phone-fit/`.

---

## REQ-K1 Minimum touch target on all supported viewports

**REQ-K1.1** Every key on the on-screen keypad SHALL have a minimum touch-target
size of 44 × 44 CSS px at viewports ≥ 360 px.  At 320 px (minimum supported
viewport) the key width SHALL be as close as possible to 44 px; a tolerance of
up to 4 px below (i.e. ≥ 40 px) is acceptable only at exactly 320 px due to the
physical constraint of fitting 6 columns with a minimum shell gutter.

**REQ-K1.2** Keys SHALL scale up fluidly so that no key is smaller than 44 px on
any viewport from 360 px up to desktop. No horizontal scroll SHALL be introduced
at any supported viewport width.

**REQ-K1.3** On viewports ≥ 480 px keys SHALL meet the 48 × 48 px guideline from
`design.md`.

---

## REQ-K2 Alphabetical A–Z layout

**REQ-K2.1** The keypad SHALL use an alphabetical layout (A–Z) arranged in rows
matching the original 1978 talking spelling toy's layout:
  - Row 1: A B C D E F G  (7 keys)
  - Row 2: H I J K L M N  (7 keys)
  - Row 3: O P Q R S T U  (7 keys)
  - Row 4: V W X Y Z  (5 keys)
  - Row 5 (action): Backspace (⌫) and Enter/Submit (↵)  (2 keys)

**REQ-K2.2** The alphabetical layout SHALL replace the QWERTY layout. QWERTY rows
(10-9-7) are removed.

**REQ-K2.3** The physical keyboard A–Z mapping in `ToyScreen` is unchanged — it
maps to letter events regardless of the on-screen layout.

---

## REQ-K3 Key sizing on target viewports

| Viewport | Measured key width (old QWERTY) | Target (A-Z, 7/row) |
|----------|---------------------------------|----------------------|
| 320 px   | ~22 px (fails 44 px)            | ≥ 44 px              |
| 375 px   | ~27 px (fails 44 px)            | ≥ 44 px              |
| 768 px+  | ~36 px (fails 44 px)            | ≥ 48 px (≥ 480 px)   |

With 7 keys per row and a 320 px shell, each 1fr cell is ≈ 320 / 7 ≈ 45 px
(before gap), which meets the minimum. The CSS grid fluid layout already
established in the `--row-cols` approach continues to apply.

---

## REQ-K4 No regressions

**REQ-K4.1** The `--row-cols` CSS custom-property approach SHALL be retained; each
row still calls `rowEl.style.setProperty('--row-cols', String(row.length))`.

**REQ-K4.2** The bottom action row (Backspace + Submit) SHALL remain 2 columns.

**REQ-K4.3** All existing key-press, ARIA, and contrast behaviours SHALL be
unchanged.

---

## REQ-K5 Narrow-viewport 6-column mode

**REQ-K5.1** On viewports narrower than 360 px the keypad letter rows SHALL use
6 columns instead of 7, with the layout:
  - Row 1: A B C D E F    (6 keys)
  - Row 2: G H I J K L    (6 keys)
  - Row 3: M N O P Q R    (6 keys)
  - Row 4: S T U V W X    (6 keys)
  - Row 5: Y Z            (2 keys, `--row-cols: 2`)
  - Row 6: ⌫  ↵           (2 keys, `--row-cols: 2`)

**REQ-K5.2** The 6-column switch SHALL be implemented in `Keypad.ts` using a
`matchMedia('(max-width: 359px)')` check at mount time, setting `--row-cols`
accordingly per row.

**REQ-K5.3** On viewports ≥ 360 px the standard 7-column layout (REQ-K2.1)
SHALL apply. The 6-column layout MUST NOT appear on 360 px and above.

**REQ-K5.4** The action row (Backspace + Submit) SHALL always use `--row-cols: 2`
regardless of the column mode.

---

## REQ-K6 Narrow-screen gutter and gap reduction

**REQ-K6.1** On viewports ≤ 420 px the outer page gutter (`.toy-screen` padding)
SHALL be reduced to a minimum of 8 px on each side to maximise the usable
shell width.

**REQ-K6.2** On viewports ≤ 420 px the `.toy-shell` horizontal padding SHALL be
reduced so the shell interior is as wide as possible while retaining its plastic
bevel appearance.

**REQ-K6.3** On viewports ≤ 420 px the inter-key gap on `.keypad__row` SHALL be
approximately 4 px (a fixed value, not `clamp`-based), and the keypad container
gap SHALL match.

**REQ-K6.4** These narrow-screen reductions SHALL NOT apply above 420 px; desktop
appearance is unchanged.
