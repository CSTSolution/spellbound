/**
 * ModeSelector.ts — Spell / Say It / Mystery mode toggle.
 *
 * Three tab-style buttons. The mode shown (`pendingMode ?? mode` of the round
 * store) has aria-pressed="true". A click calls `onSelect(mode)` and nothing
 * else: what a tap does (switch at once, wait for the outcome, do nothing for
 * the mode already shown) is decided by the toy screen, which owns both the
 * round store and the Mystery store (`.kiro/specs/mode-switch-now/`).
 *
 * Refs: REQ-7.1–REQ-7.2, REQ-8.1–REQ-8.2, REQ-9.1–REQ-9.2 (as changed by
 * mode-switch-now), MYST-11.1.
 */

import type { RoundStore } from '../store/round.js';
import type { GameMode } from '../../../shared/types/index.js';
import { createDisposer, listen, withDestroy } from '../lib/destroyable.js';
import type { Destroyable } from '../lib/destroyable.js';

export type ModeSelectorOptions = {
  /** Read only: the pressed button follows it. */
  store: RoundStore;
  /** A button was clicked. */
  onSelect: (mode: GameMode) => void;
};

/**
 * Creates the ModeSelector element.
 */
export function createModeSelector(opts: ModeSelectorOptions): Destroyable {
  const { store, onSelect } = opts;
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
    onSelect('spell');
  });

  listen(disposer, sayItBtn, 'click', () => {
    onSelect('say-it');
  });

  listen(disposer, mysteryBtn, 'click', () => {
    onSelect('mystery');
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
