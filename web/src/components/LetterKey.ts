/**
 * LetterKey.ts — Single chunky key component.
 *
 * Creates a <button> with:
 *   - aria-label="letter X"
 *   - pressed animation (translateY 2px + shadow shrink, 80 ms)
 *   - minimum 48 × 48 px touch target (enforced by keypad.css)
 *   - no internal audio — the caller (Keypad → ToyScreen) handles SFX
 *
 * Refs: REQ-2.1, REQ-2.2, design.md key styles.
 */

export type LetterKeyOptions = {
  letter: string;           // Single A–Z character (uppercase)
  onPress: (letter: string) => void;
};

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
