/**
 * ModeSelector.ts — Spell / Say It / Mystery mode toggle.
 *
 * Three tab-style buttons. The active mode has aria-pressed="true".
 * Dispatches SET_MODE to the round store; the reducer queues it for the
 * next round if one is in progress (REQ-9.2). The round store only remembers
 * the choice; ToyScreen reads it when the next round starts, so a change made
 * during a Mystery round also lands at the next round (MYST-11.3).
 *
 * Refs: REQ-7.1–REQ-7.2, REQ-8.1–REQ-8.2, REQ-9.1–REQ-9.2, MYST-11.1.
 */

import type { RoundStore } from '../store/round.js';
import { createDisposer, listen, withDestroy } from '../lib/destroyable.js';
import type { Destroyable } from '../lib/destroyable.js';

export type ModeSelectorOptions = {
  store: RoundStore;
};

/**
 * Creates the ModeSelector element.
 */
export function createModeSelector(opts: ModeSelectorOptions): Destroyable {
  const { store } = opts;
  const disposer = createDisposer();

  const root = document.createElement('div');
  root.className = 'mode-selector';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Game mode');

  const spellBtn = document.createElement('button');
  spellBtn.type = 'button';
  spellBtn.className = 'mode-btn';
  spellBtn.textContent = '🔊 Spell';
  spellBtn.setAttribute('aria-label', 'Spell mode: hear the word, type it');

  const sayItBtn = document.createElement('button');
  sayItBtn.type = 'button';
  sayItBtn.className = 'mode-btn';
  sayItBtn.textContent = '🔡 Say It';
  sayItBtn.setAttribute('aria-label', 'Say It mode: hear each letter, type the word');

  const mysteryBtn = document.createElement('button');
  mysteryBtn.type = 'button';
  mysteryBtn.className = 'mode-btn';
  mysteryBtn.textContent = '👻 Mystery';
  mysteryBtn.setAttribute('aria-label', 'Mystery mode: guess the letters of a hidden word');

  listen(disposer, spellBtn, 'click', () => {
    store.dispatch({ type: 'SET_MODE', mode: 'spell' });
  });

  listen(disposer, sayItBtn, 'click', () => {
    store.dispatch({ type: 'SET_MODE', mode: 'say-it' });
  });

  listen(disposer, mysteryBtn, 'click', () => {
    store.dispatch({ type: 'SET_MODE', mode: 'mystery' });
  });

  function render(): void {
    const { mode, pendingMode } = store.getState();
    // Display the effective upcoming mode (pending takes visual priority)
    const effective = pendingMode ?? mode;
    spellBtn.setAttribute('aria-pressed', String(effective === 'spell'));
    sayItBtn.setAttribute('aria-pressed', String(effective === 'say-it'));
    mysteryBtn.setAttribute('aria-pressed', String(effective === 'mystery'));
  }

  render();
  disposer.add(store.subscribe(render));

  root.append(spellBtn, sayItBtn, mysteryBtn);
  return withDestroy(root, disposer.run);
}
