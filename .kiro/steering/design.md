---
inclusion: fileMatch
fileMatchPattern: "web/**"
---

# Design steering: Spellbound

## Visual language — the toy shell

The UI must feel like a physical object, not a flat app.

| Element | Spec |
|---------|------|
| Shell colour | Orange: `#E8650A` base, `#C4500A` shadow edge, `#FF8C3A` highlight |
| Shell material | CSS box-shadow + border to suggest moulded plastic; subtle bevel |
| LCD strip | Black background (`#0A0A0A`), green phosphor text (`#6EFF6E`), monospace font (e.g. `VT323` or `Courier New`), scanline texture overlay at ~8% opacity |
| Keys | Chunky, rounded rectangles; `#F5E6D0` keycap, `#D4C4A8` side face; pressed state drops 2 px and darkens; click feedback required (sound + micro-animation) |
| Ghost | Simple SVG ghost character; friendly, slightly goofy; appears on LCD strip as a sprite, not a full-screen overlay |
| Background | Dark purple `#1A0A2E` with subtle floating particles (reduced-motion: static) |

## Typography

- LCD display text: `VT323` (self-hosted woff2), fallback `monospace`. All caps. Letter-spacing `0.1em`.
- UI labels (key legends, mode names): `Nunito` (self-hosted woff2) or `Fredoka One`, fallback `sans-serif`. Rounded, friendly, high legibility for children.
- Dyslexia-friendly option: swap body/label font to `OpenDyslexic` (self-hosted woff2, the author's unmodified files) when user toggles the setting. Store preference in `localStorage`.
- Minimum body text size: `16px`. LCD display text: `24px` minimum on mobile.

## Sound rules

- Every key press plays a distinct mechanical click (short, ~30 ms).
- Correct answer: upbeat chime sequence (≤ 2 s), ghost cheers animation.
- Wrong answer (first miss): soft "oooh" sound, gentle wobble on the LCD.
- Two misses / reveal: gentle descending tone, word appears on LCD with a shimmer.
- Word spoken (TTS): play before the child types; replay button always visible.
- **Quiet mode:** when enabled, suppress all sounds except TTS voice. No auto-play of TTS in quiet mode — require a tap/click to hear the word.
- All audio files: MP3 only (every supported browser decodes MP3). Load via Web Audio API; do not use `<audio>` tags for sound effects (latency).
- Pre-load sound sprites at app start; do not fetch on demand during play.

## Motion rules

- Key press: `transform: translateY(2px)` + shadow shrink, 80 ms ease-in-out.
- Correct answer: ghost bounces (3 cycles, 600 ms total), LCD flashes green once.
- Wrong answer: LCD text shakes horizontally (3 cycles, 300 ms).
- Reveal: letters appear one by one on LCD, 120 ms apart.
- Transitions between screens: simple fade (200 ms); no slides or flips.
- **Reduced motion (`prefers-reduced-motion: reduce`):**
  - Disable all bounces, shakes, and staggered reveals.
  - Replace with instant state changes or a single 150 ms opacity fade.
  - Ghost still changes expression (static frame swap), no animation.
  - Floating background particles: frozen.
  - Reduced-motion must also be toggleable via an in-app switch (persisted in `localStorage`), because many children's devices don't have the OS preference set.

## Accessibility rules

1. **Contrast:** all text on LCD meets WCAG AA (4.5:1 minimum). UI labels on orange shell meet AA. Check with Colour Contrast Analyser before shipping.
2. **Touch targets:** every interactive element ≥ 44 × 44 px (CSS px). Keys on the on-screen keypad must be ≥ 48 × 48 px.
3. **Keyboard-only play:** the full Spell, Say It and Mystery Word flows must be completeable using only a physical keyboard. Letter keys map directly to keypad keys. `Enter` submits (Spell and Say It). `Space` replays the word audio (in Mystery Word it is "Hear it"). `Backspace` deletes last letter (Spell and Say It). In Mystery Word each letter key is one guess, and `Enter` and `Backspace` do nothing. Tab order must be logical.
4. **Focus indicators:** visible focus ring on every interactive element; do not suppress `outline` without replacing it with an equally visible custom style.
5. **ARIA:** LCD strip has `role="status"` and `aria-live="polite"` so screen readers announce the current word and feedback. Key buttons have `aria-label` with the letter.
6. **Dyslexia-friendly font:** toggle in settings; applies to all non-LCD text. Icon: a stylised "Aa".
7. **Quiet mode:** icon in the toy shell (speaker with X). Suppresses all non-voice audio.
8. **Reduced-motion toggle:** icon in settings (person running with X). Works independently of OS setting.
9. **Colour alone is never the sole indicator** of correct/wrong feedback — pair colour change with sound (or quiet-mode icon change) and text.
