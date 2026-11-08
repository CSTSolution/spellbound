# Design: phone-fit

Supplements `.kiro/steering/design.md` (visual language, accessibility) and
`mobile-keypad-contrast/design.md` for this bugfix. Happy-dom has no layout, so
the numbers below are computed from the CSS, not measured; task 9 (human)
measures them.

---

## 1. Decisions

| # | Decision | Why |
|---|----------|-----|
| D1 | One new file, `web/src/styles/phone-fit.css`, imported last in `main.ts`. No edit to `shell.css`, `keypad.css`, `mystery.css` or `parent.css`. | Same specificity, later file wins. The phone rules are in one place and the old files (and their tests) stay as they are. |
| D2 | Three tiers by media query: **T1** `max-width: 479px`; **T3** `max-width: 359px`; **T2** `max-width: 479px and max-height: 600px`. | 479 is the complement of the existing `min-width: 480px` key rule. 359 is the existing 6-column switch. 600 separates the 568 px phones from the 640 to 667 px ones, which fit without the tightest squeeze. |
| D3 | The keypad is **CSS only**: `.keypad` is a grid and `.keypad__row` is `display: contents`. `Keypad.ts` is not changed. | The keys are in the DOM in the order A to Z, ⌫, ↵ in both mount layouts. Grid auto-placement then makes the rows: at 7 columns A–G, H–N, O–U, V W X Y Z ⌫ ↵; at 6 columns A–F, G–L, M–R, S–X, Y Z ⌫ ↵. The layout follows a resize and a rotation, which the mount-time `matchMedia` in `Keypad.ts` could not. The old tests of `--row-cols` and the rows still hold. |
| D4 | The shell becomes a 2-column grid with named areas. DOM order is not changed. | Visual order = DOM order (settings, Replay, keys), so the tab order is right (WCAG 2.4.3). |
| D5 | Settings on the left and Replay on the right of one row below the LCD. | Frees one 44 px row plus a gap. Replay hidden (Spell feedback) or `no-show` (Mystery) leaves the settings in the row, so the row keeps its height; before, Spell lost 60 px under the keys whenever Replay was hidden. |
| D6 | Modes stay below the keypad (see section 5). | A compact mode row above the LCD would cost 50 px; the 320 × 568 case has only about 60 px spare. |
| D7 | `viewport-fit=cover` is added, with `env(safe-area-inset-*)` padding on `body` and `.splash`. | Not needed to avoid overlap (iOS lays the page out inside the safe area without it), but it makes the insets real and lets the purple page reach the screen edges. The padding makes it safe. It is 0 where there is no inset. |
| D8 | On phones up to 600 px tall, the message and wrong-letters lines of Mystery reserve one row, not two. | See section 4. MYST-18 is kept by making the reserved size equal to the size the text takes. |

## 2. The numbers

All sizes are CSS px. Assumptions: the key is 44 px high; Mystery cells have
font 24 px, line height 1.2 and a block size of 1.5em = 36 px; the dim LCD lines
are 16 px with line height 1.2 = 19.2 px (two rows = 38.4 px). Shell and
gutter paddings are the ones in `phone-fit.css`.

### 2.1 Key width (from the CSS values)

`key = (width − 2 × gutter − 2 × shell padding − (columns − 1) × gap) / columns`
with gutter 4, shell padding 8, gap 4:

| Width | Columns | Key width |
|-------|---------|-----------|
| 320 | 6 | 46.0 |
| 359 | 6 | 52.5 |
| 360 | 7 | 44.6 |
| 375 | 7 | 46.7 |
| 390 | 7 | 48.9 |
| 479 | 7 | 61.6 |

Before this fix the key at 360 px was 43.4 px (gutter 8). The gutter is now 4,
so 7 columns reach 44 px from 356 px wide. `phone-fit.css.test.ts` recomputes
this table from the CSS.

### 2.2 Height of the stack to the bottom of the keypad (Mystery)

| Part | T1 (tall phones) | T2 (≤ 600 px high) |
|------|------------------|--------------------|
| Bar: padding-top + select (48) | 6 + 48 | 4 + 48 |
| Page padding-top | 6 | 4 |
| Shell padding-top | 8 | 6 |
| LCD: padding | 16 | 12 |
| Ghost | 51 | 38 |
| LCD gap | 6 | 4 |
| Message / cells / wrong / left | 38.4 / 36 / 38.4 / 19.2 | 19.2 / 36 / 19.2 / 19.2 |
| Gaps inside `.mystery` (3) | 12 | 6 |
| Gap to controls row | 8 | 6 |
| Controls row (settings, Replay) | 44 | 44 |
| Gap to keypad | 8 | 6 |
| Keypad, 7 columns (4 rows) | 4 × 44 + 3 × 4 = 188 | – |
| Keypad, 6 columns (5 rows) | 5 × 44 + 4 × 4 = 236 | 236 |
| **Keypad bottom, 7 columns** | **533** | – |
| **Keypad bottom, 6 columns** | 581 | **507.6** |

Against the targets:

| Viewport | Tier | Columns | Keypad bottom | Spare |
|----------|------|---------|---------------|-------|
| 390 × 664 | T1 | 7 | 533 | 131 |
| 375 × 667 | T1 | 7 | 533 | 134 |
| 360 × 640 | T1 | 7 | 533 | 107 |
| 320 × 568 | T2 + T3 | 6 | 507.6 | 60 (56 with the 4 px key shadow) |

For 10 letters, the cells take one row on every one of these (LCD content width
is at least 280 px at 320 px wide: 10 cells of 24 px and 9 gaps of 2 px = 258 px).
Eleven to 20 letters take a second row at 320 px (+38 px, 546 px at 320 × 568),
which still fits. Spell and Say It are shorter than Mystery (LCD about 146 px in T1 and 125 px in
T2, instead of 217 and 154 px), so they have more spare. These are estimates:
the largest uncertainty is the real line height of Nunito and VT323 (task 9).

Before the fix, at 375 × 667: keypad 587 to 823 (156 px past the bottom).

### 2.3 What is saved

| Change | Saved (T1) |
|--------|-----------|
| Pack select and Grown-ups on one row, label hidden | 162 → 60 px above the shell |
| Settings and Replay on one row | 44 + 16 + 44 + 16 → 44 + 8 |
| Y, Z, ⌫, ↵ on the last row (7 columns) | 48 (one row) |
| Smaller ghost, LCD padding, gaps, 1em cells | about 60 |

## 3. The pieces

### 3.1 Bar

```
.toy-bar   nowrap, align-items: center, padding 6px 4px 0
  .pack-picker   flex: 1 1 0; min-width: 0
    label.pack-picker__label    clipped (not drawn, still the select's label)
    select                      width 100%, 48 px high, text-overflow: ellipsis
  button.toy-bar__parent        flex: 0 0 auto, 48 px high
```

Below 360 px the button's text node is clipped like the label and the 🔒 shows.
The selector is `.toy-bar__parent > :not(.btn-icon)`; the icon span is
`aria-hidden`, so the accessible name is the clipped word, "Grown-ups".

### 3.2 Shell

```
.toy-screen > .toy-shell        grid, columns: auto minmax(0, 1fr)
   areas:  "lcd lcd" / "settings replay" / "keypad keypad"
   > .lcd-strip      lcd
   > .shell-settings settings (flex-start)
   > .replay-btn     replay   (justify-self: end, padding 12 px)
   > .keypad         keypad
```

The selector is `.toy-screen > .toy-shell` and not `.toy-shell`: the parent
area re-uses the class (`toy-shell parent-panel`) and must not change.

Width of the controls row at 320 px: shell content 296 px; settings
3 × 44 + 2 × 8 = 148 px; gap 8; so 140 px for Replay. "Replay" in the dyslexia
font needs about 100 px (14 px bold, 0.05em spacing, icon, 12 px padding). "Hear
it" is shorter.

### 3.3 Keypad

```
.keypad          grid, repeat(7, minmax(0, 1fr)), gap 4px   (6 columns ≤ 359px)
.keypad__row     display: contents
```

`minmax(0, 1fr)` lets a column shrink below its content, so a wide label cannot
cause a sideways scroll. The `--row-cols` inline property is ignored here (it
is only read by `repeat(var(--row-cols, 7), 1fr)` in `keypad.css` for the
other widths).

### 3.4 LCD

T1: padding 8 px, gap 6 px, ghost 64 × 51 px, `min-height: 0` (the strip was
110 px minimum; Spell needs about 115 anyway), Mystery cells 1em wide with 2 px
gaps (fixed cells 0.6em). T2: padding 6 × 8 px, gap 4 px, ghost 48 × 38 px.

## 4. MYST-18 and the one-row lines

MYST-18 says the keys do not move within one word. `mystery.css` makes the
message and wrong-letters line reserve two rows up to 420 px wide, because
text might wrap there. The longest message is `NO Q. TRY ANOTHER!` (18
characters) and the longest wrong-letters line `NOT IN IT: Q X Z W V` (20
characters: the sixth wrong letter ends the round). At 16 px with 0.1em
letter-spacing a character is 8 px in VT323 and 11.2 px in the fallback
(Courier New), so 20 characters take 160 px or 224 px. The LCD content width at
320 px is at least 280 px. So at T2 one row is enough in both fonts and the
reserved size is the used size. T1 keeps the two-row reservation (the old
rule is not touched; the old test still checks it).

If task 9 shows that the keys move at 320 px, remove the last rule of the T2
block; the shortfall at 320 × 568 grows by 38 px (the 320 × 568 case then has
about 22 px spare).

## 5. Mode buttons

They stay below the keypad. At T1 heights they are visible without scrolling
(they end at about 597 px at 375 × 667 in Mystery, against 667). At 320 × 568
they end at about 566 px, at the edge, plus 12 px of page padding, and they may
wrap to two rows; so a child may have to scroll a little to see them. The keys
do not need it.

## 6. Safe areas and standalone

- `index.html`: `viewport-fit=cover`.
- `body` and `.splash`: `padding: env(safe-area-inset-top, 0px) env(…-right, 0px)
  env(…-bottom, 0px) env(…-left, 0px)`. `box-sizing: border-box` is global, so
  `min-height: 100dvh` on `body` already includes the padding.
- `apple-mobile-web-app-status-bar-style` stays `black` and the manifest is not
  changed (`pwa-assets.test.ts` is not edited).
- The service worker precaches the build output; the new CSS is a bundled
  asset. No change to the worker.

## 7. What does not change

Keys stay 44 px high (48 px from 480 px), colours and fonts are not touched,
`Keypad.ts` and `ToyShell.ts` are not touched, the order of the keys is A to Z,
⌫, ↵. The dyslexia switch only changes `font-family` and spacing of non-LCD
buttons; the controls row has 140 px for Replay and the bar 184 px or more for
the select at 360 px (Grown-ups with its word in the dyslexia font needs about
150 px).

## 8. Old spec text that changes

- `mobile-keypad-contrast` REQ-K2.1, K4.2 and K5.1 describe an action row of
  its own. They get one note: up to 479 px the rows are flowed by CSS and ⌫ ↵
  share the last row (this spec).
- `mystery-word` MYST-18 is unchanged; design 4 above says why the one-row
  reservation keeps it.
