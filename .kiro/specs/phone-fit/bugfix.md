# Bugfix spec: the keypad runs off the bottom of a phone screen

Follows `mobile-keypad-contrast` (which fixed the width) and `grown-ups-gate`.
This one fixes the height, and adds the safe-area padding that the same phones
need in standalone mode.

---

## Current behaviour

On common phones the keypad does not fit the screen, so a child must scroll to
reach the keys. Measured in Mystery mode at 320 to 390 px wide: the keypad
starts at 587 px and ends at 823 px. The word-pack label, the pack select and
Grown-ups take 162 px before the toy starts. At 375 × 667 the keypad runs
156 px past the bottom. iPhone Safari's visible height on a 390 × 844 phone is
only about 664 px, because of its toolbars.

## Expected behaviour

> **Changed by `stable-keypad`:** the compact layout of this fix (tier T1) now
> also applies to wide screens up to 939 px high, so a laptop fits without
> scrolling. "Desktop looks the same as now" (FIT-5) holds from 940 px high.
> The LCD also has one fixed minimum height (`stable-keypad.css`).

In portrait, measured on page load with no scrolling, in Spell, Say It and
Mystery Word, the bottom edge of the keypad is inside the viewport:

| Size (w × h) | Rule | Tier in this fix |
|--------------|------|------------------|
| 390 × 664 | MUST | T1 |
| 375 × 667 | MUST | T1 |
| 360 × 640 | MUST | T1 |
| 320 × 568, words up to 10 letters | SHOULD | T2 + T3 |

Hard limits that still hold:

- Every key at least 44 × 44 px, also at 320 px. No tap target is made smaller
  anywhere (keys 44 px high; Replay, settings and mode buttons 44 px; the pack
  select and Grown-ups 48 px). A key is never shrunk to make the keypad fit.
- No sideways scroll. LCD text contrast stays at AA (colours are not changed).
  The dyslexia font still fits its labels.
- MYST-18: within one word the keys do not move. A 20-letter custom word may
  be taller than the viewport and may scroll; it still wraps, with no sideways
  scroll.
- Desktop and wider screens look the same as now. The fix uses media queries
  on width and height, no user-agent checks. The look stays the toy's.
- In standalone mode nothing sits under the notch or the home bar.

## Reproduction steps

1. Open the app in browser device mode at 375 × 667 and choose Mystery.
2. The word-pack label, select and Grown-ups take two rows (162 px with the
   padding), the settings buttons a row, the LCD about 280 px, Replay a row.
3. The keypad starts near 587 px and ends near 823 px; scroll to reach the
   last two rows.

## Root cause

Nothing is wrong with one element; the vertical space is spent in layers that
were each sized for a tall screen:

| Layer | Height at 375 px (before) | Why |
|-------|---------------------------|-----|
| Page top + toy bar | 162 px | The label above the select, a 48 px select, and Grown-ups wrapped to a second row (`flex: 1 1 200px` + button > 343 px) |
| Shell padding + settings row | 24 + 44 + 16 px | Settings buttons own a row |
| LCD (Mystery) | about 281 px | 16 px padding, an 80 × 64 px ghost, a message and a wrong-letters line that each reserve two rows (MYST-18), 8 px gaps |
| Replay row | 44 + 32 px | Its own row, between LCD and keypad |
| Keypad | 236 px | 5 rows: 4 letter rows and a row of only ⌫ ↵ |

At 360 px wide the 7-column keys were also 43.4 px wide (page gutter 8, shell
padding 8, gap 4: (360 − 32 − 24) / 7), just under 44 px. This is fixed on
the way (gutter 4 px).

## Fix

CSS only, in one new file `web/src/styles/phone-fit.css` (loaded last), plus
one meta tag. See `design.md` for the budget.

1. **Bar:** the pack select and Grown-ups share one row. The "Word pack" label
   stays in the DOM and keeps labelling the select; it is only not drawn
   (visually hidden). Below 360 px Grown-ups is the 🔒 only; its word is
   visually hidden, so its accessible name stays, and the target stays 48 px.
2. **Controls row:** inside the shell the settings buttons (left) and Replay
   (right) share one row below the LCD. DOM order is unchanged, so the tab
   order (settings, Replay, keys) matches what is drawn.
3. **Keypad:** the row wrappers draw nothing (`display: contents`) and the
   keypad is one grid, 7 columns (6 below 360 px). Y, Z, ⌫ and ↵ share the last
   row: 4 rows at 7 columns, 5 rows at 6. Key height stays 44 px. The page
   gutter is 4 px and the shell padding 8 px, so 7 keys are at least 44 px wide
   from 356 px.
4. **LCD:** smaller padding and gaps, a 64 px ghost (48 px on short phones),
   Mystery cells 1em wide instead of 1.25em (the font stays 24 px). On short
   phones (height at most 600 px) the message and wrong-letters lines reserve
   one row instead of two.
5. **Safe areas:** `viewport-fit=cover` in `index.html`, and `body` and the
   splash padded with `env(safe-area-inset-*)`.

No change to `Keypad.ts`, `ToyShell.ts`, the service worker, the guard, the
practice engine or `api-client.ts`.

## Regression tests

| Test | Where | Verifies |
|------|-------|----------|
| Media queries exist for width 479, 359 and 479 + height 600; the structural rules are inside them; outside them only the safe-area rules | `phone-fit.css.test.ts` | FIT-5 (desktop unchanged) |
| Key width from the parsed gutter, padding and gap is at least 44 px at 320, 359, 360, 375, 390 and 479 px, with 6 columns below 360 px | `phone-fit.css.test.ts` | FIT-3 |
| No height or width rule makes a key, Replay, settings or mode button smaller than 44 px | `phone-fit.css.test.ts` | FIT-3 |
| The label is clipped, not `display: none`; the Grown-ups word is clipped, not removed | `phone-fit.css.test.ts` | FIT-2 |
| Shell grid areas and the four children assigned to them | `phone-fit.css.test.ts` | FIT-2 |
| No `overflow-x: scroll/auto`; columns are `minmax(0, 1fr)` | `phone-fit.css.test.ts` | FIT-4 |
| Mystery cell still 24 px font; the 420 px two-row reservation in `mystery.css` is intact; the one-row reservation only in the short-height query | `phone-fit.css.test.ts` | MYST-18 |
| Safe-area padding on all four sides of `body` and `.splash`; `viewport-fit=cover` in `index.html`; `phone-fit.css` imported after `mystery.css` | `phone-fit.css.test.ts` | FIT-6 |
| Keys flow in the order A–Z, ⌫, ↵ in both mount layouts; the flow rows at 7 and 6 columns are the intended ones; rows hold only buttons | `Keypad.flow.test.ts` | FIT-1 |
| Shell children are `shell-settings`, `lcd-strip`, `replay-btn`, `keypad` in that order | `ToyShell.test.ts` | FIT-2 |
| The pack label is bound to the select | `PackPicker.test.ts` | FIT-2 |
| Positions at five sizes, in three modes, in a browser | task 9 (human) | FIT-1 |

## Files changed

See `tasks.md`.
