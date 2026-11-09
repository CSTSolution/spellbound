# Bugfix spec: the keypad moves between modes, and a laptop has to scroll

Follows `phone-fit` (which fitted the keypad to a phone) and `mode-switch-now`
(which made a mode tap switch at once). MYST-18 only made the keypad stable
inside one Mystery round. This one makes it stable across all three modes and
every state, and makes the whole toy, mode buttons included, fit a laptop.

---

## Current behaviour

Mode switching is now instant, so the keypad jumps straight under the child's
finger. Real browser measurements, top of the A key and LCD height, on a
Level 1 word:

| Viewport | Spell typing | Spell "try again" | Spell reveal | Say It listening | Mystery |
|---|---|---|---|---|---|
| 320x568 key top | 255.3 | 255.3 | 281.5 | 255.3 | 277.1 |
| 390x664 key top | 339.8 | 339.8 | 357.2 | 339.8 | 375.2 |
| 390x664 LCD height | 151.7 | 151.7 | 186.5 | 151.7 | 222.5 |
| 1280x800 LCD height | 216.7 | 216.7 | 272.7 | 216.7 | 251.1 |

At 1280x800 the bottom of the mode buttons was at 882 px in Spell and 916.6 px
in Mystery, against an 800 px viewport, so a laptop has to scroll to reach
them. The desktop key tops also jumped (482.2, 422.2, 478.2, 516.6).

## Expected behaviour

Decided by Son. The ids are used in the tests.

| # | Rule |
|---|------|
| SK-1 | At any one viewport size, the keypad and the mode buttons stay at exactly the same position across all three modes and every state: splash, listening, typing, try again, correct, reveal, and Mystery guessing, solved and word-shown. So the LCD has one fixed height at each breakpoint in every mode, tall enough for its tallest ordinary content, with the content centred. Word lengths up to 10 letters fit at 320 px without changing it. A longer custom word may wrap, as it does today, and is not clipped and does not overlap. The dyslexia font holds too. |
| SK-2 | At laptop sizes, the whole toy including the mode buttons fits with no scrolling at 1280x800 and 1280x720, in every mode. Media queries on `min-height`/`max-height` and sizing, as `phone-fit.css` does. Keys stay at least 44 px. No user-agent or device checks. If something cannot fit at a size, it is reported, not clipped. |
| SK-3 | The phone sizes in `phone-fit` (390x664, 375x667, 360x640) still fit, with at least 40 px spare below the mode buttons; 320x568 needs at least 16 px, with the mode buttons fully on screen. No sideways scroll and keys of at least 44 x 44 px at all four. Fixing the LCD height costs the Spell screen some spare room; that is expected. **Why 16 px at 320x568:** measured in a browser, that size has 21 px spare. Getting to 40 px there would mean shrinking a tap target, the keys' gaps or the cells, which the hard limits below forbid. Accepted by Son. |
| SK-4 | `.lcd-hint` (`WORD: ...`) and the quiet hint still fit without moving anything. |
| SK-5 | With the dyslexia font on, the three mode buttons stay on one row at every phone width (479 px and under), so the toy fits at 320x568 with the keypad at the same position in every state. Each button stays at least 44 px tall, keeps its label and its accessible name. |

Hard limits that still hold: no tap target is made smaller (keys 44 px, 48 px
from 480 px wide; Replay, settings and mode buttons 44 px; the pack select and
Grown-ups 48 px); no sideways scroll; LCD colours and the LCD font size are
not changed; mode switching is not changed; the toy keeps its look.

## Reproduction steps

1. Open the app at 390 x 664, dismiss the splash, wait for the word.
2. Note where the A key is. Tap Mystery: the keypad is 35 px lower. Tap Spell,
   get a word wrong twice: during the reveal it is 17 px lower.
3. Open the app at 1280 x 800. The mode buttons are below the fold.

## Root cause

Read in the code, not guessed from the numbers.

1. **The LCD takes the height of its content.** `.lcd-strip` has
   `min-height: 110px` and grows. What it holds differs by mode and state:
   Spell typing is ghost, message and the typed line; the reveal adds the
   revealed word; Mystery replaces message and typed line with four lines and
   a row of cells. The keypad is below it, so it moves by the difference.
2. **Replay is `hidden` in `feedback-correct`, `feedback-miss`, `reveal` and
   `idle`** (`ReplayButton.ts`) and `.replay-btn[hidden]` is `display: none`.
   At phone sizes phone-fit puts it in a grid row with the settings buttons,
   so the row keeps its height. Above 479 px it has a row of its own and the
   keypad rose 60 px (the desktop `422.2` and `478.2` key tops).
3. **The ghost is an inline `<svg>`**, which sits on the text baseline and adds
   a few px under it that depend on the page font (5.5 px in the table:
   `186.5 - 181` and the like). It changes with the dyslexia font.
4. **Mystery's message and wrong-letters lines reserve two rows up to 420 px
   wide** (`mystery.css`, MYST-18). That is 38 px more than the text takes at
   320 to 420 px wide.
5. **The typed line wraps at 10 letters on a 320 px phone.** `AttemptDisplay.ts`
   sets `letter-spacing: 0.25em` inline; 19 characters (10 letters and 9
   spaces) at 24 px are 296 px, and the LCD is 280 px wide. Its minimum height
   is `2em`, so a second row also moves the keypad.
6. **The laptop does not fit because the roomy layout is about 880 px tall.**
   Measured above the keys: key top = LCD height + 265.5 px at 1280 wide (the
   bar 90, shell padding, settings row, Replay row, gaps). Then 5 rows of 48 px
   keys (256), shell padding, gap and the mode buttons (92). With the tallest
   LCD (about 270 px) the mode buttons end near 884 px; phone-fit's compact
   layout ends near 630 px.

## Fix

CSS, one new file `web/src/styles/stable-keypad.css` (loaded last), one query
widened in `phone-fit.css`, and the three inline styles of the typed line moved
into the CSS.

1. **Fixed LCD height** (`.lcd-strip { min-height }`), computed from the CSS
   with F the LCD font size (`--text-lcd-min`: 24 px up to 480 px wide, 40 px
   from 800 px wide). The tallest ordinary content is the Spell reveal (or
   Spell with the `WORD:` hint): padding + ghost + message + `1.2 F` + `2 F` +
   gaps. Mystery is a little shorter above F = 27 and taller below. Content is
   centred (`.lcd-strip` already does this). A word that wraps makes the LCD
   taller; it is never clipped. See `design` values below.
2. **Compact layout for short wide screens.** The T1 query of `phone-fit.css`
   (one-row bar, controls row, 4-row keypad, compact LCD) becomes
   `(max-width: 479px), (min-width: 480px) and (max-height: 939px)`. A laptop
   at 1280x800 or 1280x720 gets the phone's compact toy. From 940 px high the
   roomy layout stays as it is. This changes phone-fit FIT-5 ("desktop looks the
   same") for heights up to 939 px; that is the point of SK-2.
3. **Replay keeps its place**: `.toy-screen > .toy-shell > .replay-btn[hidden]`
   is `display: flex; visibility: hidden`. It stays `hidden` in the DOM and
   `aria-hidden`; it is not seen, clicked or focused, like `.no-show`.
4. **The ghost svg is `display: block`**: no font-dependent gap, so the LCD
   height no longer depends on the page font.
5. **Typed line**: `min-height: 2em`, `letter-spacing: 0.25em` and
   `text-align: center` move from inline style to `.lcd-attempt`. In the
   compact layout the spacing is `0.1em`: ten letters are 228 px of 280 px at
   320 px wide, and 380 px of 440 px at F = 40. On short phones the row is
   `1.2em`.
6. **One-row Mystery lines in the compact layout**: message and wrong-letters
   lines reserve `1.2em`. The longest are 20 characters: 160 px in VT323, 224 px
   in the fallback font, in an LCD at least 280 px wide, so the reserved size is
   the size the text takes (MYST-18 stays true). `mystery.css` is not edited.
7. **Short phones (320x568 and the like)**: a little less padding and gap, a
   40 x 32 px ghost, Mystery's inner gap 1 px, LCD `140px`. No tap target
   changes.

No change to `Keypad.ts`, `ToyShell.ts`, the mode-switch code, the service
worker, the guard, `server/` or any colour or font.

### Chosen LCD heights

| Layout | Applies to | `min-height` | Tallest content |
|--------|------------|--------------|-----------------|
| Compact, F = 24 | 479 px wide and under | `3.2 F + 108` = 184.8 px | 181.0 (reveal, hint); Mystery 178.6 |
| Compact, F = 40 | 480 px wide and up, up to 939 px high (1280x800, 1280x720) | 236 px | 232.2; Mystery 202.6 |
| Short phone | 479 px wide and under, up to 600 px high | 140 px | 138.6 (Mystery); reveal 122.8 |
| Roomy, F = 40 | 480 px wide and up, 940 px high and up | `max(3.2 F + 142, 1.5 F + 190)` = 270 px | 267.2; Mystery 245.6 |
| Roomy, F = 24 | 480 px wide | 226 px | Mystery 221.6; reveal 216 |

### Estimated spare height below the mode buttons

Computed from the CSS values; the human measures them (task 7).

| Viewport | Layout | Mode buttons end | Spare |
|----------|--------|------------------|-------|
| 390x664 | compact | 564.8 | 99 |
| 375x667 | compact | 564.8 | 102 |
| 360x640 | compact | 564.8 | 75 |
| 320x568 | short phone | 538 | **30** (target 40; not met) |
| 1280x800 | compact, F = 40 | 632 | 168 |
| 1280x720 | compact, F = 40 | 632 | 88 |
| tall laptop or tablet, 940 px high | roomy | 883.5 | 56 |

At 320x568 the spare is short of SK-3's 40 px by about 10 px. Reaching it needs
one of: key rows 2 px apart instead of 4 (saves 8), a 44 px select (saves 4,
below phone-fit's 48 px limit), or smaller Mystery cells. None is done, because
each restyles the toy or shrinks a target. Reported, not clipped.

## SK-5: the mode buttons wrap with the dyslexia font at 320 px

Found in the browser at 320x568: with the dyslexia font on, Spell and Say It
share a row and Mystery is alone on a second row. The mode buttons end at
590 px, so Mystery is 22 px off the 568 px screen, and the keypad no longer sits
where it does in the other states.

**Root cause.** `base.css` gives every button (`button:not(.key):not(.lcd-text)`)
and `.mode-selector` `letter-spacing: 0.05em` and `word-spacing: 0.1em` when
`data-dyslexia-font` is on. OpenDyslexic is a wide face already, and `mystery.css`
lets the row wrap (`flex-wrap: wrap`, `flex: 1 1 auto`). At 320 px the row is
312 px; with 8 px gaps and 8 px side padding the three labels do not fit, so the
last one wraps. The pack name and the Replay label get the same spacing from the
same rule; they do not move the layout and are left alone.

**Fix.** `stable-keypad.css`, phone widths only (`max-width: 479px`), dyslexia
font on, and only `.mode-btn`: `letter-spacing: 0`, `word-spacing: 0`, side
padding 4 px, `white-space: nowrap`; `.mode-selector` gets `flex-wrap: nowrap`
and a 4 px gap. Spacing stays on the LCD, Snap a list, the pack name and Replay,
because wide spacing helps some dyslexic readers. Not changed: the font, the
font size, the labels, the accessible names, `min-height: 44px`, the toy screen
above 479 px wide. `.mode-btn.mode-btn` raises the specificity above base.css.

**Expected at 320 px** (estimate, to be measured): the row is 312 px; the three
buttons are about 82 px (Spell), 88 px (Say It) and 106 px (Mystery) wide, each
44 px tall, on one row, with the mode buttons ending where they do in the other
states (547 px).

**Test.** `stable-keypad.css.test.ts`: the override exists only for phone widths
and only for `.mode-btn`; row does not wrap; height, labels and font size are not
touched; specificity is above base.css; rough width estimate.

## Regression tests

| Test | Where | Verifies |
|------|-------|----------|
| Rules exist; only width and height queries; no user-agent or `try_files` style check; no sideways scroll | `stable-keypad.css.test.ts` | SK-1, SK-2 |
| LCD `min-height` per layout; no fixed `height` or `max-height` | `stable-keypad.css.test.ts` | SK-1 |
| The LCD minimum is at least the tallest content (typing, reveal, hint, Mystery) at F = 24 and F = 40, in every layout, and at most 8 px more | `stable-keypad.css.test.ts` | SK-1, SK-4 |
| Ten typed letters and the revealed word take one row at 320 px and at F = 40; the quiet hint and the longest Mystery lines take one row | `stable-keypad.css.test.ts` | SK-1, SK-4 |
| Replay `hidden` keeps its slot (`display: flex; visibility: hidden`); the element is still `hidden` | `stable-keypad.css.test.ts` | SK-1 |
| Ghost is a block; the typed line style is in the CSS and not inline | `stable-keypad.css.test.ts`, `AttemptDisplay.ts` | SK-1 |
| Estimated spare: 40 px or more on three phones; laptops inside the viewport; roomy inside 940 px; 320x568 recorded at 30 | `stable-keypad.css.test.ts` | SK-2, SK-3 |
| No tap target smaller than 44 px; no colour, font or text size rule | `stable-keypad.css.test.ts` | SK-2, SK-3 |
| `stable-keypad.css` is the last import; phone-fit's T1 query is the widened one | `phone-fit.css.test.ts`, `stable-keypad.css.test.ts` | SK-2 |
| Positions at every size and state, in a browser | task 7 (human) | SK-1 to SK-4 |

## Files changed

See `tasks.md`.
