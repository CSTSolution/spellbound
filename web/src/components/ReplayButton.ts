/**
 * ReplayButton.ts — Replay word / letter audio button.
 *
 * Always visible during `typing` and `listening` phases.
 * Hidden during feedback, reveal, and idle (child can't do anything with it).
 *
 * The Space key shortcut is handled by ToyScreen's global keydown listener,
 * not here, to keep the component free of global event attachment.
 *
 * Refs: REQ-1.2, REQ-1.3, REQ-8.3.
 */

import type { RoundStore } from '../store/round.js';
import { createDisposer, listen, withDestroy } from '../lib/destroyable.js';
import type { Destroyable } from '../lib/destroyable.js';

export type ReplayButtonOptions = {
  store: RoundStore;
  /** Called when the button is clicked — play word or letter sequence. */
  onReplay: () => void;
};

/**
 * Creates the ReplayButton element and subscribes to the store.
 */
export function createReplayButton(opts: ReplayButtonOptions): Destroyable {
  const { store, onReplay } = opts;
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
    const { phase } = store.getState();
    const visible = phase === 'typing' || phase === 'listening';
    btn.hidden = !visible;
    btn.setAttribute('aria-hidden', visible ? 'false' : 'true');
  }

  render();
  disposer.add(store.subscribe(render));

  return withDestroy(btn, disposer.run);
}
