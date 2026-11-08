# Requirements: phone-fit

Supplements `mobile-keypad-contrast` (width), `mystery-word` (MYST-13, MYST-18)
and `pwa-offline` (standalone). EARS keywords in capitals. "Fits" means: in
portrait, on page load, with no scrolling, the bottom edge of `.keypad` is at
or above the bottom of the viewport.

---

## FIT-1 The keypad fits

**FIT-1.1** In Spell, Say It and Mystery Word the keypad SHALL fit at 390 × 664, 375 × 667 and 360 × 640 (CSS px).

**FIT-1.2** In the same three modes the keypad SHOULD fit at 320 × 568 for words up to 10 letters. IF it does not, the shortfall SHALL be reported in px.

**FIT-1.3** A key SHALL NOT be made smaller to meet FIT-1.1 or FIT-1.2.

**FIT-1.4** The mode buttons MAY stay below the keypad and be reached by scrolling.

## FIT-2 One row each

**FIT-2.1** Up to 479 px wide, THE pack select and Grown-ups SHALL share one row.

**FIT-2.2** The "Word pack" label SHALL stay in the DOM bound to the select (`for`), and SHALL be visually hidden, not removed (not `display: none`, not `visibility: hidden`).

**FIT-2.3** Below 360 px wide Grown-ups MAY show only the 🔒; its word SHALL stay in the DOM (visually hidden), so its accessible name is "Grown-ups", and the target SHALL be at least 44 × 44 px (it is 48 × 48 px).

**FIT-2.4** Up to 479 px wide, THE settings buttons and Replay SHALL share one row below the LCD, and THE tab order SHALL match what is drawn (settings, Replay, keys). The DOM order of the shell children SHALL NOT change.

**FIT-2.5** WHEN Replay is not shown (`hidden`, or `no-show` in Mystery), THE row SHALL keep its height, so the keys do not move.

## FIT-3 Targets

**FIT-3.1** Every key SHALL be at least 44 × 44 px at every width from 320 px, including 360 px (7 columns) and 320 px (6 columns).

**FIT-3.2** No tap target SHALL be smaller than before: keys 44 px high (48 px from 480 px), Replay, settings and mode buttons 44 px, the pack select and Grown-ups 48 px.

**FIT-3.3** The keypad SHALL use 7 columns from 360 px up to 479 px, and 6 columns below 360 px. Y, Z, ⌫ and ↵ SHALL share the last row in both (4 rows at 7 columns, 5 rows at 6).

## FIT-4 No sideways scroll, wrapping, text

**FIT-4.1** There SHALL be no sideways scroll of the page from 320 px wide, in the dyslexia font too.

**FIT-4.2** A Mystery word of up to 20 letters SHALL wrap onto more rows and SHALL NOT scroll sideways (MYST-13.6). The cell font SHALL stay at 24 px or more.

**FIT-4.3** The Replay, "Hear it", settings and Grown-ups labels SHALL fit their row at 320 px wide in the dyslexia font.

**FIT-4.4** LCD colours SHALL NOT change (contrast stays at AA).

## FIT-5 Desktop and wider screens

**FIT-5.1** At 480 px wide and above, THE rules of `phone-fit.css` SHALL NOT change the layout: its only rules outside a media query are the safe-area paddings, which are 0 where there is no inset.

**FIT-5.2** The fix SHALL use media queries on width and height, not user-agent or device checks.

## FIT-6 Standalone and safe areas

**FIT-6.1** `index.html` SHALL set `viewport-fit=cover`.

**FIT-6.2** `body` and the splash SHALL be padded on all four sides with `env(safe-area-inset-*)`, so in standalone mode nothing sits under the notch or the home bar.

**FIT-6.3** The checks in `pwa-assets.test.ts` SHALL keep passing (that file is not edited; the tags it reads are unchanged).

## FIT-7 Keys do not move (MYST-18)

**FIT-7.1** Within one Mystery word the keys SHALL NOT move at any phone size.

**FIT-7.2** WHERE the message and the wrong-letters line reserve one row instead of two (height at most 600 px), THE longest text of each (20 characters) SHALL fit one row of the LCD at 320 px wide in the LCD font and in the fallback font.

## FIT-8 Out of scope

**FIT-8.1** Not in this spec: landscape phones, tablets, the service worker, the guard, the practice engine, `api-client.ts`, `server/`, sound, colours, the order of the keys, new settings.
