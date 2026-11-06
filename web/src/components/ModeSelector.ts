/**
 * ModeSelector.ts — Spell / Say It mode toggle.
 *
 * Two tab-style buttons. The active mode has aria-pressed="true".
 * Dispatches SET_MODE to the round store; the reducer queues it for the
 * next round if one is in progress (REQ-9.2).
 *
 * Refs: REQ-7.1–REQ-7.2, REQ-8.1–REQ-8.2, REQ-9.1–REQ-9.2.
 */

import type { RoundStore } from '../store/round.js';

export type ModeSelectorOptions = {
  store: RoundStore;
};

/**
 * Creates the ModeSelector element.
 */
export function createModeSelector(opts: ModeSelectorOptions): HTMLElement {
  const { store } = opts;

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

  spellBtn.addEventListener('click', () => {
    store.dispatch({ type: 'SET_MODE', mode: 'spell' });
  });

  sayItBtn.addEventListener('click', () => {
    store.dispatch({ type: 'SET_MODE', mode: 'say-it' });
  });

  function render(): void {
    const { mode, pendingMode } = store.getState();
    // Display the effective upcoming mode (pending takes visual priority)
    const effective = pendingMode ?? mode;
    spellBtn.setAttribute('aria-pressed', String(effective === 'spell'));
    sayItBtn.setAttribute('aria-pressed', String(effective === 'say-it'));
  }

  render();
  store.subscribe(render);

  root.append(spellBtn, sayItBtn);
  return root;
}
