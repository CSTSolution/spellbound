# Tasks: phone-fit

---

- [x] **1. Write the bugfix spec**
  `bugfix.md`, `requirements.md`, `design.md` and this file.

- [x] **2. `phone-fit.css`**
  Create `web/src/styles/phone-fit.css` as in `design.md` 3: safe-area padding on `body` and `.splash`; T1 (`max-width: 479px`): one-row bar with the label clipped, 4 px page gutter, shell grid with the areas `lcd`, `settings replay`, `keypad`, smaller LCD, 1em Mystery cells, keypad grid with `display: contents` rows; T3 (`max-width: 359px`): 6 columns, Grown-ups as an icon with its word clipped; T2 (`max-width: 479px and max-height: 600px`): tighter bar, shell, LCD, 38 px ghost, one-row message and wrong-letters lines. Scope the shell rules with `.toy-screen > .toy-shell` (the parent area re-uses `toy-shell`). No tap target gets smaller.
  → Refs: FIT-1 to FIT-5, FIT-7.

- [x] **3. Viewport tag and import**
  `web/index.html`: `viewport-fit=cover` in the viewport meta. `web/src/main.ts`: `import './styles/phone-fit.css'` after `mystery.css`. Do not edit `pwa-assets.test.ts`, the manifest or the service worker.
  → Refs: FIT-6.

- [x] **4. CSS tests**
  `web/src/styles/phone-fit.css.test.ts`, in the style of `mystery.css.test.ts` (reads the CSS text): media queries; only safe-area rules outside them; key width at 320, 359, 360, 375, 390 and 479 computed from the parsed gutter, padding, gap and column count; no target smaller than 44 px; label and Grown-ups word clipped and not removed; shell areas and children; no sideways scroll; Mystery cell font; the 420 px rule of `mystery.css` intact and the one-row rule only in the short-height query; safe-area paddings; `viewport-fit=cover`; the import order in `main.ts`.
  → Refs: FIT-2 to FIT-7.

- [x] **5. Keypad structure test**
  `web/src/components/Keypad.flow.test.ts`: in the standard and the narrow mount layout the keys are in the order A to Z, ⌫, ↵; rows hold only buttons; flowing the keys into 7 columns gives the rows A–G, H–N, O–U, V W X Y Z ⌫ ↵ (4 rows) and into 6 columns A–F, G–L, M–R, S–X, Y Z ⌫ ↵ (5 rows). `Keypad.ts` is not changed.
  → Refs: FIT-3.3.

- [x] **6. Shell and picker structure tests**
  Append to `ToyShell.test.ts`: the direct children of `.toy-shell` are `shell-settings`, `lcd-strip`, `replay-btn`, `keypad` in that order. New `PackPicker.test.ts`: the label has `for` equal to the select's `id` and the text "Word pack".
  → Refs: FIT-2.2, FIT-2.4.

- [x] **7. Old spec notes**
  `mobile-keypad-contrast/requirements.md`: one note that up to 479 px the rows are flowed by CSS (this spec). Nothing else in the old specs.
  → Refs: design 8.

- [x] **8. Checkpoint: type-check, tests, build (human)**
  Human runs `npm run typecheck`, `npx vitest --run` and the build, and sends any failures. `pwa-assets.test.ts` must pass without edits.

- [x] **9. Measure at five sizes (human)**
  In browser device mode (or on phones), for each size below, in Spell, Say It and Mystery, load the page, do not scroll, and run in the console:
  ```js
  const k = document.querySelector('.keypad').getBoundingClientRect();
  const keys = [...document.querySelectorAll('.key')].map((e) => e.getBoundingClientRect());
  ({
    keypadTop: k.top, keypadBottom: k.bottom, viewport: innerHeight,
    fits: k.bottom <= innerHeight,
    minKey: [Math.min(...keys.map((b) => b.width)), Math.min(...keys.map((b) => b.height))],
    sideways: document.documentElement.scrollWidth > innerWidth,
  });
  ```
  Sizes: 390 × 664, 375 × 667, 360 × 640 (must fit); 320 × 568 with a word of up to 10 letters (should fit; if not, send the number of px it is off); and 320 × 568 with the dyslexia font on. Expected from `design.md` 2.2: keypad bottom about 533 (first three) and 508 (320 × 568), `minKey` at least 44 × 44, `sideways` false. Also check: (a) in Mystery, play a word with 5 wrong letters at 320 × 568 and see that the keys do not move (the one-row lines, design 4); (b) a 20-letter custom word wraps with no sideways scroll; (c) the dyslexia font: Replay, Hear it, the settings buttons and Grown-ups fit their row at 320 px; (d) 360 × 640 keys are 44 px wide or more; (e) 481 px wide and desktop look as before; (f) Tab order: settings, Replay, keys; (g) LCD text contrast and the focus rings look as before.
  → Refs: FIT-1, FIT-3, FIT-4, FIT-7.

- [ ] **10. Standalone check (human)**
  On an iPhone with a notch, add the app to the Home Screen and open it: nothing sits under the notch or the home bar, and the splash is centred. Check the same in Safari (no extra gap at the bottom).
  → Refs: FIT-6.
