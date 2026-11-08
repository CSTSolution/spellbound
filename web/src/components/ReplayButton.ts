/**
 * ReplayButton.ts — Replay word / letter audio button.
 *
 * Spell and Say It: always visible during `typing` and `listening` phases.
 * Hidden during feedback, reveal, and idle (child can't do anything with it).
 *
 * Mystery Word: the same button is called "Hear it" (accessible name
 * "Hear the word (Space)"), is visible only while a round is being guessed,
 * and is not shown when the round has ended (MYST-8.1). It then keeps its
 * space in the layout (class `no-show`, `visibility: hidden`, not `hidden`),
 * so the keys do not move (MYST-18.5).
 *
 * The Space key shortcut is handled by ToyScreen's global keydown listener,
 * not here, to keep the component free of global event attachment.
 *
 * Refs: REQ-1.2, REQ-1.3, REQ-8.3, MYST-8.1, MYST-15.2.
 */

import type { RoundStore } from '../store/round.js';
import type { MysteryStore } from '../store/mystery.js';
import { createDisposer, listen, withDestroy } from '../lib/destroyable.js';
import type { Destroyable } from '../lib/destroyable.js';

export type ReplayButtonOptions = {
  store: RoundStore;
  mystery: MysteryStore;
  /** Called when the button is clicked — play word or letter sequence. */
  onReplay: () => void;
};

/**
 * Creates the ReplayButton element and subscribes to both stores.
 */
export function createReplayButton(opts: ReplayButtonOptions): Destroyable {
  const { store, mystery, onReplay } = opts;
  const disposer = createDisposer();

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'replay-btn';
  btn.setAttribute('aria-label', 'Replay word (Space)');

  // Icon + label
  const iconSpan = document.createElement('span');
  iconSpan.setAttribute('aria-hidden', 'true');
  iconSpan.textContent = '▶';

  const labelSpan = document.createElement('span');
  labelSpan.textContent = 'Replay';

  btn.append(iconSpan, labelSpan);

  listen(disposer, btn, 'click', () => {
    onReplay();
  });

  function render(): void {
    const mysteryPhase = mystery.getState().phase;
    if (mysteryPhase !== 'idle') {
      labelSpan.textContent = 'Hear it';
      btn.setAttribute('aria-label', 'Hear the word (Space)');
      // An ended round keeps the button's space: `no-show` (visibility: hidden)
      // makes it unseen, unclickable, unfocusable and unread, never `hidden`
      // (MYST-18.5, MYST-8.1).
      const visible = mysteryPhase === 'guessing';
      btn.hidden = false;
      btn.classList.toggle('no-show', !visible);
      btn.setAttribute('aria-hidden', visible ? 'false' : 'true');
      return;
    }

    labelSpan.textContent = 'Replay';
    btn.setAttribute('aria-label', 'Replay word (Space)');
    btn.classList.remove('no-show');
    const { phase } = store.getState();
    const visible = phase === 'typing' || phase === 'listening';
    btn.hidden = !visible;
    btn.setAttribute('aria-hidden', visible ? 'false' : 'true');
  }

  render();
  disposer.add(store.subscribe(render));
  disposer.add(mystery.subscribe(render));

  return withDestroy(btn, disposer.run);
}
