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
 * Letters go through the letter router: in a Mystery round a press is a
 * guess (no key click), otherwise it is the click plus the round's LETTER
 * event. WHILE a Mystery round is active the keys of tried letters show their
 * state (a mark, a pattern, `aria-disabled`, a name that says the state) and
 * ⌫ and ↵ are `aria-disabled` and do nothing; they keep their size.
 *
 * Refs: REQ-2.1, REQ-2.3, REQ-2.4, REQ-K2, REQ-K5 (alphabetical layout),
 *       MYST-2.3, MYST-2.6, MYST-12.
 */

import { createLetterKey, setLetterKeyState } from './LetterKey.js';
import type { LetterKeyState } from './LetterKey.js';
import type { RoundStore } from '../store/round.js';
import type { MysteryStore } from '../store/mystery.js';
import type { LetterRouter } from '../lib/letter-input.js';
import { createDisposer, listen, withDestroy } from '../lib/destroyable.js';
import type { Destroyable } from '../lib/destroyable.js';
import { wordLetters } from '../../../shared/logic/mystery.js';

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
  /** The Mystery round store (key states, ⌫ and ↵ while a Mystery round is active). */
  mystery: MysteryStore;
  /** Where a letter press goes (guess, or click plus LETTER). */
  router: LetterRouter;
  /** Called on a ⌫ press outside Mystery — for SFX. */
  onAnyPress: () => void;
};

/**
 * Creates the Keypad element and returns it with a `destroy()`.
 *
 * Selects between the standard 7-column layout (≥ 360 px) and the narrow
 * 6-column layout (< 360 px) using a matchMedia check at mount time.
 */
export function createKeypad(opts: KeypadOptions): Destroyable {
  const { store, mystery, router, onAnyPress } = opts;
  const disposer = createDisposer();

  // Choose layout based on viewport width at mount time.
  // matchMedia is available in all browsers and in happy-dom / jsdom test envs.
  const isNarrow = typeof window !== 'undefined'
    && window.matchMedia('(max-width: 359px)').matches;

  const rows: ReadonlyArray<ReadonlyArray<string>> = isNarrow ? ROWS_NARROW : ROWS;

  const root = document.createElement('div');
  root.className = 'keypad';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Spelling keypad');

  const letterKeys = new Map<string, HTMLButtonElement>();
  const keyStates = new Map<string, LetterKeyState>();

  function handleLetter(letter: string): void {
    router.letter(letter);
  }

  // ── Letter rows ──────────────────────────────────────────────────────
  for (const row of rows) {
    const rowEl = document.createElement('div');
    rowEl.className = 'keypad__row';
    // Fluid grid: tell CSS how many equal columns this row needs
    rowEl.style.setProperty('--row-cols', String(row.length));

    for (const letter of row) {
      const key = createLetterKey({ letter, onPress: handleLetter });
      letterKeys.set(letter, key);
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
  listen(disposer, backspaceBtn, 'pointerdown', (e) => { if (e.isPrimary) backspaceBtn.classList.add('pressed'); });
  listen(disposer, backspaceBtn, 'pointerup', () => backspaceBtn.classList.remove('pressed'));
  listen(disposer, backspaceBtn, 'pointerleave', () => backspaceBtn.classList.remove('pressed'));
  listen(disposer, backspaceBtn, 'pointercancel', () => backspaceBtn.classList.remove('pressed'));
  listen(disposer, backspaceBtn, 'click', () => {
    if (router.isMysteryActive()) return; // MYST-2.3: nothing happens
    onAnyPress();
    store.dispatch({ type: 'BACKSPACE' });
  });

  const submitBtn = document.createElement('button');
  submitBtn.type = 'button';
  submitBtn.className = 'key key--wide';
  submitBtn.textContent = '↵';
  submitBtn.setAttribute('aria-label', 'Submit answer');
  listen(disposer, submitBtn, 'pointerdown', (e) => { if (e.isPrimary) submitBtn.classList.add('pressed'); });
  listen(disposer, submitBtn, 'pointerup', () => submitBtn.classList.remove('pressed'));
  listen(disposer, submitBtn, 'pointerleave', () => submitBtn.classList.remove('pressed'));
  listen(disposer, submitBtn, 'pointercancel', () => submitBtn.classList.remove('pressed'));
  listen(disposer, submitBtn, 'click', () => {
    if (router.isMysteryActive()) return; // MYST-2.3: nothing happens
    store.dispatch({ type: 'SUBMIT' });
  });

  bottomRow.append(backspaceBtn, submitBtn);
  root.appendChild(bottomRow);

  // ── Key states from the Mystery store ────────────────────────────────
  function renderMystery(): void {
    const m = mystery.getState();
    const active = m.phase !== 'idle' && m.target !== null;
    const inWord = active && m.target !== null ? wordLetters(m.target.word) : [];

    for (const [upper, btn] of letterKeys) {
      const lower = upper.toLowerCase();
      let next: LetterKeyState = 'new';
      if (active && m.guessed.includes(lower)) next = inWord.includes(lower) ? 'hit' : 'miss';
      if (keyStates.get(upper) !== next) {
        keyStates.set(upper, next);
        setLetterKeyState(btn, next);
      }
    }

    // ⌫ and ↵ do nothing in this mode: say so, and keep their size.
    for (const btn of [backspaceBtn, submitBtn]) {
      if (active) btn.setAttribute('aria-disabled', 'true');
      else btn.removeAttribute('aria-disabled');
    }
  }

  renderMystery();
  disposer.add(mystery.subscribe(renderMystery));

  return withDestroy(root, disposer.run);
}
