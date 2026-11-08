/**
 * LetterKey.ts — Single chunky key component.
 *
 * Creates a <button> with:
 *   - aria-label="letter X"
 *   - pressed animation (translateY 2px + shadow shrink, 80 ms)
 *   - minimum 48 × 48 px touch target (enforced by keypad.css)
 *   - no internal audio — the caller (Keypad → ToyScreen) handles SFX
 *
 * In a Mystery round a key can show that its letter was already tried
 * (`setLetterKeyState`): a mark on the key (a check for a hit, a cross for a
 * miss), `aria-disabled="true"` and an accessible name that says the state.
 * The key is not `disabled`, so it stays focusable (design D13). The key text
 * and the key size never change.
 *
 * Refs: REQ-2.1, REQ-2.2, design.md key styles, MYST-12.1, MYST-12.2.
 */

export type LetterKeyOptions = {
  letter: string;           // Single A–Z character (uppercase)
  onPress: (letter: string) => void;
};

/** `new` = plain; `hit` = tried, in the word; `miss` = tried, not in the word. */
export type LetterKeyState = 'new' | 'hit' | 'miss';

const MARK_CLASS = 'key__mark';

/**
 * Creates a single letter key button element.
 */
export function createLetterKey(opts: LetterKeyOptions): HTMLButtonElement {
  const { letter, onPress } = opts;
  const upper = letter.toUpperCase();

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'key key--letter';
  btn.textContent = upper;
  btn.dataset['letter'] = upper;
  btn.setAttribute('aria-label', `letter ${upper}`);

  // ── Press animation ──────────────────────────────────────────────────
  function addPressed(): void {
    btn.classList.add('pressed');
  }
  function removePressed(): void {
    btn.classList.remove('pressed');
  }

  btn.addEventListener('pointerdown', (e) => {
    // Only primary button (left click / touch)
    if (e.isPrimary) addPressed();
  });
  btn.addEventListener('pointerup', removePressed);
  btn.addEventListener('pointerleave', removePressed);
  btn.addEventListener('pointercancel', removePressed);

  btn.addEventListener('click', () => {
    onPress(upper);
  });

  return btn;
}

/**
 * Set the tried-key state of a letter key made by `createLetterKey`.
 * Calling it again with the same state changes nothing.
 */
export function setLetterKeyState(btn: HTMLButtonElement, state: LetterKeyState): void {
  const upper = btn.dataset['letter'] ?? '';
  const oldMark = btn.querySelector(`.${MARK_CLASS}`);
  if (oldMark !== null) oldMark.remove();

  btn.classList.toggle('key--hit', state === 'hit');
  btn.classList.toggle('key--miss', state === 'miss');

  if (state === 'new') {
    btn.removeAttribute('aria-disabled');
    btn.setAttribute('aria-label', `letter ${upper}`);
    return;
  }

  btn.setAttribute('aria-disabled', 'true');
  btn.setAttribute('aria-label', state === 'hit' ? `letter ${upper}, in the word` : `letter ${upper}, not in the word`);

  const mark = document.createElement('span');
  mark.className = MARK_CLASS;
  mark.setAttribute('aria-hidden', 'true');
  mark.textContent = state === 'hit' ? '✓' : '✕';
  btn.appendChild(mark);
}
