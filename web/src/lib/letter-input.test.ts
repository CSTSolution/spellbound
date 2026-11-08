/**
 * letter-input.test.ts — The letter router (property P18), with fake stores.
 */

import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { createLetterRouter } from './letter-input.js';
import type { RoundStore } from '../store/round.js';
import type { MysteryStore } from '../store/mystery.js';
import { INITIAL_MYSTERY_STATE } from '../../../shared/logic/mystery.js';
import type { MysteryState } from '../../../shared/logic/mystery.js';
import { INITIAL_ROUND_STATE } from '../../../shared/logic/round.js';

function fakes(active: boolean) {
  const roundDispatch = vi.fn();
  const mysteryDispatch = vi.fn();
  const playClick = vi.fn();
  const mysteryState: MysteryState = active
    ? { ...INITIAL_MYSTERY_STATE, phase: 'guessing', target: { word: 'cat' } }
    : INITIAL_MYSTERY_STATE;
  const round = { getState: () => INITIAL_ROUND_STATE, dispatch: roundDispatch, subscribe: () => () => undefined } as RoundStore;
  const mystery = {
    getState: () => mysteryState,
    dispatch: mysteryDispatch,
    subscribe: () => () => undefined,
    destroy: () => undefined,
  } as MysteryStore;
  return { router: createLetterRouter({ round, mystery, playClick }), roundDispatch, mysteryDispatch, playClick };
}

describe('createLetterRouter', () => {
  it('Mystery active: a press is a GUESS, with no click and nothing for the round store', () => {
    const { router, roundDispatch, mysteryDispatch, playClick } = fakes(true);
    expect(router.isMysteryActive()).toBe(true);
    router.letter('A');
    expect(mysteryDispatch).toHaveBeenCalledOnce();
    expect(mysteryDispatch).toHaveBeenCalledWith({ type: 'GUESS', letter: 'A' });
    expect(playClick).not.toHaveBeenCalled();
    expect(roundDispatch).not.toHaveBeenCalled();
  });

  it('Mystery inactive: a click, then LETTER to the round store', () => {
    const { router, roundDispatch, mysteryDispatch, playClick } = fakes(false);
    expect(router.isMysteryActive()).toBe(false);
    router.letter('B');
    expect(playClick).toHaveBeenCalledOnce();
    expect(roundDispatch).toHaveBeenCalledWith({ type: 'LETTER', letter: 'B' });
    expect(mysteryDispatch).not.toHaveBeenCalled();
  });
});

describe('P18: router', () => {
  const arbLetters = fc.array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'), { maxLength: 30 });

  it('active: each press goes to GUESS once, never to the click or the round store', () => {
    fc.assert(
      fc.property(arbLetters, (letters) => {
        const { router, roundDispatch, mysteryDispatch, playClick } = fakes(true);
        for (const l of letters) router.letter(l);
        expect(mysteryDispatch).toHaveBeenCalledTimes(letters.length);
        expect(playClick).not.toHaveBeenCalled();
        expect(roundDispatch).not.toHaveBeenCalled();
      }),
    );
  });

  it('inactive: each press clicks once and sends LETTER once', () => {
    fc.assert(
      fc.property(arbLetters, (letters) => {
        const { router, roundDispatch, mysteryDispatch, playClick } = fakes(false);
        for (const l of letters) router.letter(l);
        expect(playClick).toHaveBeenCalledTimes(letters.length);
        expect(roundDispatch).toHaveBeenCalledTimes(letters.length);
        expect(mysteryDispatch).not.toHaveBeenCalled();
      }),
    );
  });
});
