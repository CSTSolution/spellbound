/**
 * MysteryDisplay.ts — The hidden word on the LCD strip.
 *
 * Paints `viewOf(mystery.getState())`:
 *
 *   .mystery                      (hidden while the round is idle)
 *     p.lcd-text.lcd-text--dim    message                    aria-hidden
 *     div.mystery-word            one span.mystery-cell per cell   aria-hidden
 *     p.lcd-text.lcd-text--dim    wrong letters              aria-hidden, `no-show` when empty
 *     p.lcd-text.lcd-text--dim    tries left                 aria-hidden, `no-show` when empty
 *     p.visually-hidden           announcement (read by the LCD live region)
 *
 * While a round is active the three lines stay in the layout: an empty line
 * gets the `no-show` class (`visibility: hidden`), never `hidden`, so the keys
 * do not move (MYST-18). Only the whole `.mystery` is hidden, while idle.
 *
 * All text is set with textContent. A blank is an empty cell with an
 * underline (CSS), never an underscore. A cell shown by the end-of-round
 * reveal has its own class so it differs from a found cell by more than
 * colour (MYST-6.4).
 *
 * Refs: MYST-6.4, MYST-13.1 to MYST-13.4.
 */

import type { MysteryStore } from '../store/mystery.js';
import { viewOf } from '../../../shared/logic/mystery-text.js';
import { withDestroy } from '../lib/destroyable.js';
import type { Destroyable } from '../lib/destroyable.js';

export type MysteryDisplayOptions = {
  mystery: MysteryStore;
};

function line(): HTMLParagraphElement {
  const p = document.createElement('p');
  p.className = 'lcd-text lcd-text--dim';
  p.setAttribute('aria-hidden', 'true');
  return p;
}

export function createMysteryDisplay(opts: MysteryDisplayOptions): Destroyable {
  const { mystery } = opts;

  const root = document.createElement('div');
  root.className = 'mystery';

  const messageEl = line();
  messageEl.classList.add('mystery-message');

  const wordEl = document.createElement('div');
  wordEl.className = 'mystery-word';
  wordEl.setAttribute('aria-hidden', 'true');

  const wrongEl = line();
  wrongEl.classList.add('mystery-wrong');

  const leftEl = line();
  leftEl.classList.add('mystery-left');

  const announceEl = document.createElement('p');
  announceEl.className = 'visually-hidden mystery-announcement';

  root.append(messageEl, wordEl, wrongEl, leftEl, announceEl);

  function render(): void {
    const state = mystery.getState();
    if (state.phase === 'idle') {
      root.hidden = true;
      messageEl.textContent = '';
      wordEl.replaceChildren();
      wrongEl.textContent = '';
      leftEl.textContent = '';
      announceEl.textContent = '';
      return;
    }

    const view = viewOf(state);
    root.hidden = false;
    messageEl.textContent = view.message;

    wordEl.replaceChildren(
      ...view.cells.map((cell) => {
        const span = document.createElement('span');
        span.className = `mystery-cell mystery-cell--${cell.kind}`;
        span.textContent = cell.char;
        return span;
      }),
    );

    wrongEl.textContent = view.wrongLine;
    wrongEl.classList.toggle('no-show', view.wrongLine === '');
    leftEl.textContent = view.leftLine;
    leftEl.classList.toggle('no-show', view.leftLine === '');
    announceEl.textContent = view.announcement;
  }

  render();
  const unsubscribe = mystery.subscribe(render);

  return withDestroy(root, unsubscribe);
}
