/**
 * Keypad.ts — On-screen alphabetical A–Z keypad.
 *
 * Renders 26 LetterKey instances in an alphabetical layout matching the
 * original 1978 talking spelling toy, plus:
 *   - BackspaceKey (⌫) — dispatches BACKSPACE
 *   - SubmitKey    (↵) — dispatches SUBMIT
 *
 * Standard layout (7 keys per row — viewports ≥ 360 px):
 *   Row 1: A B C D E F G
 *   Row 2: H I J K L M N
 *   Row 3: O P Q R S T U
 *   Row 4: V W X Y Z
 *   Row 5: ⌫  ↵  (action row, --row-cols: 2)
 *
 * Narrow layout (6 keys per row — viewports < 360 px, e.g. 320 px):
 *   Row 1: A B C D E F
 *   Row 2: G H I J K L
 *   Row 3: M N O P Q R
 *   Row 4: S T U V W X
 *   Row 5: Y Z          (--row-cols: 2)
 *   Row 6: ⌫  ↵          (action row, --row-cols: 2)
 *
 * The 6-column mode is selected by a matchMedia('(max-width: 359px)') check
 * at mount time.  At 320 px with 8 px shell gutters each side this gives
 * ≈ 44.7 px per key — meeting the WCAG 44 px touch-target minimum.
 *
 * At 375 px with 7 columns the gutter reductions give ≈ 47 px per key.
 *
 * The keypad dispatches directly to the round store on each press.
 * The AudioEngine.play('key-click') call is done via the onPress callback
 * so SFX can be suppressed in quiet mode without the key knowing.
 *
 * Refs: REQ-2.1, REQ-2.3, REQ-2.4, REQ-K2, REQ-K5 (alphabetical layout).
 */

import { createLetterKey } from './LetterKey.js';
import type { RoundStore } from '../store/round.js';

// ── Standard layout — 7 keys per row (viewports ≥ 360 px) ───────────────
const ROWS = [
  ['A','B','C','D','E','F','G'],
  ['H','I','J','K','L','M','N'],
  ['O','P','Q','R','S','T','U'],
  ['V','W','X','Y','Z'],
] as const;

// ── Narrow layout — 6 keys per row (viewports < 360 px) ─────────────────
// A–X in rows of 6, then Y–Z as a 2-key row.
const ROWS_NARROW = [
  ['A','B','C','D','E','F'],
  ['G','H','I','J','K','L'],
  ['M','N','O','P','Q','R'],
  ['S','T','U','V','W','X'],
  ['Y','Z'],
] as const;

export type KeypadOptions = {
  store: RoundStore;
  /** Called on every key press (letter, backspace, or submit) — for SFX. */
  onAnyPress: () => void;
};

/**
 * Creates the Keypad element and returns it.
 *
 * Selects between the standard 7-column layout (≥ 360 px) and the narrow
 * 6-column layout (< 360 px) using a matchMedia check at mount time.
 */
export function createKeypad(opts: KeypadOptions): HTMLElement {
  const { store, onAnyPress } = opts;

  // Choose layout based on viewport width at mount time.
  // matchMedia is available in all browsers and in happy-dom / jsdom test envs.
  const isNarrow = typeof window !== 'undefined'
    && window.matchMedia('(max-width: 359px)').matches;

  const rows: ReadonlyArray<ReadonlyArray<string>> = isNarrow ? ROWS_NARROW : ROWS;

  const root = document.createElement('div');
  root.className = 'keypad';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Spelling keypad');

  function handleLetter(letter: string): void {
    onAnyPress();
    store.dispatch({ type: 'LETTER', letter });
  }

  // ── Letter rows ──────────────────────────────────────────────────────
  for (const row of rows) {
    const rowEl = document.createElement('div');
    rowEl.className = 'keypad__row';
    // Fluid grid: tell CSS how many equal columns this row needs
    rowEl.style.setProperty('--row-cols', String(row.length));

    for (const letter of row) {
      const key = createLetterKey({ letter, onPress: handleLetter });
      rowEl.appendChild(key);
    }

    root.appendChild(rowEl);
  }

  // ── Bottom row: Backspace + Submit ───────────────────────────────────
  const bottomRow = document.createElement('div');
  bottomRow.className = 'keypad__row';
  // Two equal columns for backspace and submit
  bottomRow.style.setProperty('--row-cols', '2');

  const backspaceBtn = document.createElement('button');
  backspaceBtn.type = 'button';
  backspaceBtn.className = 'key key--wide';
  backspaceBtn.textContent = '⌫';
  backspaceBtn.setAttribute('aria-label', 'Backspace');
  backspaceBtn.addEventListener('pointerdown', (e) => { if (e.isPrimary) backspaceBtn.classList.add('pressed'); });
  backspaceBtn.addEventListener('pointerup', () => backspaceBtn.classList.remove('pressed'));
  backspaceBtn.addEventListener('pointerleave', () => backspaceBtn.classList.remove('pressed'));
  backspaceBtn.addEventListener('pointercancel', () => backspaceBtn.classList.remove('pressed'));
  backspaceBtn.addEventListener('click', () => {
    onAnyPress();
    store.dispatch({ type: 'BACKSPACE' });
  });

  const submitBtn = document.createElement('button');
  submitBtn.type = 'button';
  submitBtn.className = 'key key--wide';
  submitBtn.textContent = '↵';
  submitBtn.setAttribute('aria-label', 'Submit answer');
  submitBtn.addEventListener('pointerdown', (e) => { if (e.isPrimary) submitBtn.classList.add('pressed'); });
  submitBtn.addEventListener('pointerup', () => submitBtn.classList.remove('pressed'));
  submitBtn.addEventListener('pointerleave', () => submitBtn.classList.remove('pressed'));
  submitBtn.addEventListener('pointercancel', () => submitBtn.classList.remove('pressed'));
  submitBtn.addEventListener('click', () => {
    store.dispatch({ type: 'SUBMIT' });
  });

  bottomRow.append(backspaceBtn, submitBtn);
  root.appendChild(bottomRow);

  return root;
}
