/**
 * Keypad.ts — On-screen QWERTY keypad.
 *
 * Renders 26 LetterKey instances in a 3-row QWERTY layout, plus:
 *   - BackspaceKey (⌫) — dispatches BACKSPACE
 *   - SubmitKey    (↵) — dispatches SUBMIT
 *
 * The keypad dispatches directly to the round store on each press.
 * The AudioEngine.play('key-click') call is done via the onPress callback
 * so SFX can be suppressed in quiet mode without the key knowing.
 *
 * Refs: REQ-2.1, REQ-2.3, REQ-2.4.
 */

import { createLetterKey } from './LetterKey.js';
import type { RoundStore } from '../store/round.js';

// QWERTY rows
const ROWS = [
  ['Q','W','E','R','T','Y','U','I','O','P'],
  ['A','S','D','F','G','H','J','K','L'],
  ['Z','X','C','V','B','N','M'],
] as const;

export type KeypadOptions = {
  store: RoundStore;
  /** Called on every key press (letter, backspace, or submit) — for SFX. */
  onAnyPress: () => void;
};

/**
 * Creates the Keypad element and returns it.
 */
export function createKeypad(opts: KeypadOptions): HTMLElement {
  const { store, onAnyPress } = opts;

  const root = document.createElement('div');
  root.className = 'keypad';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Spelling keypad');

  function handleLetter(letter: string): void {
    onAnyPress();
    store.dispatch({ type: 'LETTER', letter });
  }

  // ── Letter rows ──────────────────────────────────────────────────────
  for (const row of ROWS) {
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
