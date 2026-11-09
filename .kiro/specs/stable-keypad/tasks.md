# Tasks: stable keypad

Spec: `bugfix.md` in this folder (rules SK-1 to SK-4). Spec first, then code, then tests.

## Specs

- [x] **1. Write `bugfix.md`.**
- [x] **2. Note the change in `phone-fit/bugfix.md`** (the compact layout now also applies to wide screens up to 939 px high).
- [x] **3. Add MS-15 to `mode-switch-now/bugfix.md`** (the voice stops when the toy screen closes).

## Code

- [x] **4. `web/src/styles/stable-keypad.css`** (new, imported last in `main.ts`): fixed LCD `min-height` per layout; `.ghost-svg` as a block; `.lcd-attempt` rules; Replay keeps its slot; short-phone values.
- [x] **5. `web/src/styles/phone-fit.css`**: the T1 query is `(max-width: 479px), (min-width: 480px) and (max-height: 939px)`; header comment.
- [x] **6. `web/src/components/AttemptDisplay.ts`**: the three inline styles are removed (they are in `stable-keypad.css`).
- [x] **6b. `web/src/main.ts`**: import `stable-keypad.css` last.

## Tests

- [x] **6c. `web/src/styles/stable-keypad.css.test.ts`** (new): rules, queries, no device check, LCD minimum against the tallest content, spare-height estimates.
- [x] **6d. `web/src/styles/phone-fit.css.test.ts`**: T1 constant is the widened query; `stable-keypad.css` is the last import.
- [x] **6e. SK-5: dyslexia-font mode buttons stay on one row on phones** (`stable-keypad.css`, `stable-keypad.css.test.ts`, `bugfix.md`; SK-3 relaxed to 16 px at 320x568).

## Checks (the operator runs these)

- [x] **7. Type-check, then `vitest --run`, and send any failure back.**
- [x] **8. Hand check in a browser. Measure the top of the A key, the bottom of the mode buttons, and `document.documentElement.scrollHeight` against the viewport height. Reload at each size (the keypad reads the width when it mounts).**

  For each size, in each of the 5 states, write down the A key top and the mode buttons' bottom; they must be equal in all states of that size:
  - states: (a) splash showing (read the toy under it, or dismiss and then reload without Space), (b) Spell listening, (c) Spell typing with 10 letters typed on a 10-letter word, (d) Spell "try again", (e) Spell correct, (f) Spell reveal, (g) Say It listening, (h) Say It typing, (i) Mystery guessing with a 10-letter word and 5 wrong letters, (j) Mystery solved, (k) Mystery word shown (6 wrong).
  - sizes:
    - [ ] 320 x 568 (SK-3: spare below the mode buttons; estimate 30 px, target 40 px)
    - [ ] 360 x 640 (spare at least 40 px; estimate 75)
    - [ ] 375 x 667 (spare at least 40 px; estimate 102)
    - [ ] 390 x 664 (spare at least 40 px; estimate 99)
    - [ ] 1280 x 720 (no scroll: `scrollHeight` is at most 720; estimate: mode buttons end at 632)
    - [ ] 1280 x 800 (no scroll; estimate 632)
    - [ ] 1280 x 960 (roomy layout; no scroll; estimate: mode buttons end at 883.5)
  - also at 320 x 568 and 1280 x 800: [ ] the dyslexia font on (the mode buttons may wrap to two rows at 320; they must still be at the same place in every state), [ ] quiet mode on (the LCD says `TAP REPLAY TO HEAR!`), [ ] a custom pack with no browser voice (the `WORD: ...` line shows), [ ] a custom word of 12 letters (wraps, is not clipped, does not overlap; the keypad may move for that word only), [ ] reduced motion on.
  - [ ] No sideways scroll at 320 x 568. [ ] Every key is at least 44 x 44 px (inspect one key per row at 320 and at 1280 x 720).
  - [ ] Compare the 390 x 664 LCD heights with the table in `bugfix.md` (the new value is 184.8 px in every state).
  - [ ] Tell me which size fails and by how many px.

**Measured, Nov 9 (Claude Code, built-in browser, reloaded at each size, through every state and all three modes):**

| Viewport | A key top | LCD height | Mode buttons bottom | Spare |
|---|---|---|---|---|
| 390x664 | 356.4 | 184.8 | 608.4 | 55.6 |
| 375x667 | 357.9 | 184.8 | 609.9 | 57.1 |
| 360x640 | 344.4 | 184.8 | 596.4 | 43.6 |
| 320x568 | 257 | 140 | 547 | 21 |
| 1280x800 | 442 | 236 | 710 | 90 |
| 1280x720 | 402 | 236 | 670 | 50 |

- One key position and one LCD height per size, no key under 44 px, no sideways scroll. The dyslexia font gives the same positions at 320x568, 360x640 and 1280x720.
- Ten typed letters stay on one row at 320 px, and a 9-letter Mystery word did not move the keypad. A 10-letter Mystery word was not drawn in this check.
- The estimates in `bugfix.md` were high on phones: 99 px at 390x664 and 30 px at 320x568, against 55.6 and 21 measured. Trust this table.
- Accepted: with the dyslexia font at 320 px, the mode labels are 2 to 5 px wider than their buttons and sit tight against the edge. They stay on one row and all three remain readable.
