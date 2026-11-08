/**
 * letter-input.ts — One place for "a letter was pressed".
 *
 * Used by the on-screen keypad and the physical-keyboard handler:
 *  - A Mystery round is active: the press is a guess. No key click (every
 *    accepted guess has its own sound, an ignored press has none, MYST-2.6).
 *  - Otherwise: the key click, then the round store's LETTER event, exactly as
 *    before.
 *
 * Refs: MYST-2.6, design D14.
 */

import type { RoundStore } from '../store/round.js';
import type { MysteryStore } from '../store/mystery.js';

export type LetterRouter = {
  /** A letter key was pressed (upper or lower case). */
  letter: (letter: string) => void;
  /** True while a Mystery round is active (any phase but idle). */
  isMysteryActive: () => boolean;
};

export function createLetterRouter(deps: {
  round: RoundStore;
  mystery: MysteryStore;
  playClick: () => void;
}): LetterRouter {
  const { round, mystery, playClick } = deps;

  function isMysteryActive(): boolean {
    return mystery.getState().phase !== 'idle';
  }

  function letter(l: string): void {
    if (isMysteryActive()) {
      mystery.dispatch({ type: 'GUESS', letter: l });
      return;
    }
    playClick();
    round.dispatch({ type: 'LETTER', letter: l });
  }

  return { letter, isMysteryActive };
}
