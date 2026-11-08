/**
 * AttemptDisplay.ts — Shows the current typed attempt on the LCD strip.
 *
 * Subscribes to the RoundStore and updates reactively.
 * Adds a shake animation class on `feedback-miss` (unless reducedMotion).
 *
 * Accessibility: role="status" aria-live="polite" so screen readers
 * announce letter additions.
 */

import type { RoundStore } from '../store/round.js';
import { withDestroy } from '../lib/destroyable.js';
import type { Destroyable } from '../lib/destroyable.js';

export type AttemptDisplayOptions = {
  store: RoundStore;
  getReducedMotion: () => boolean;
};

/**
 * Creates the AttemptDisplay element.
 * Returns the root element to mount in the DOM.
 */
export function createAttemptDisplay(opts: AttemptDisplayOptions): Destroyable {
  const { store, getReducedMotion } = opts;

  const root = document.createElement('div');
  root.className = 'lcd-text lcd-attempt';
  root.setAttribute('role', 'status');
  root.setAttribute('aria-live', 'polite');
  root.setAttribute('aria-atomic', 'false'); // announce each letter individually
  root.setAttribute('aria-label', 'Current attempt');

  // Minimum height so the strip doesn't collapse when empty
  root.style.minHeight = '2em';
  root.style.letterSpacing = '0.25em';
  root.style.textAlign = 'center';

  let prevPhase = '';

  function render(): void {
    const state = store.getState();
    const reducedMotion = getReducedMotion();

    // Display attempt as spaced uppercase letters (or underscores for empty)
    const chars = state.attempt.toUpperCase().split('').join(' ');
    root.textContent = chars || (state.phase === 'typing' ? '_' : '');

    // Shake on first miss
    if (state.phase === 'feedback-miss' && prevPhase !== 'feedback-miss') {
      root.classList.remove('lcd-attempt--shake');
      if (!reducedMotion) {
        // Force reflow to restart animation
        void root.offsetWidth;
        root.classList.add('lcd-attempt--shake');
      }
    } else if (state.phase !== 'feedback-miss') {
      root.classList.remove('lcd-attempt--shake');
    }

    // Flash green on correct
    if (state.phase === 'feedback-correct' && prevPhase !== 'feedback-correct') {
      root.classList.remove('lcd-text--flash');
      if (!reducedMotion) {
        void root.offsetWidth;
        root.classList.add('lcd-text--flash');
      }
      root.textContent = '✓ ' + (state.target?.word.toUpperCase() ?? '');
    }

    prevPhase = state.phase;
  }

  render();
  const unsubscribe = store.subscribe(render);

  return withDestroy(root, unsubscribe);
}
