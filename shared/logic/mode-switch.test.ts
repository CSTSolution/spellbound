/**
 * mode-switch.test.ts — planModeSwitch for every Mystery phase and every pair
 * of modes (mode-switch-now MS-4, MS-5, MS-6).
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { planModeSwitch, shownMode } from './mode-switch.js';
import type { MysteryPhase } from './mystery.js';
import type { GameMode } from '../types/index.js';

const MODES: readonly GameMode[] = ['spell', 'say-it', 'mystery'];
const PHASES: readonly MysteryPhase[] = ['idle', 'guessing', 'solved', 'reveal'];

describe('planModeSwitch', () => {
  it.each(MODES)('the mode shown (%s) is ignored in every Mystery phase', (mode) => {
    for (const phase of PHASES) {
      expect(planModeSwitch({ mode, pendingMode: null }, phase, mode)).toBe('ignore');
    }
  });

  it('the mode waiting in pendingMode is the one shown, so it is ignored; the running mode is not', () => {
    expect(planModeSwitch({ mode: 'spell', pendingMode: 'mystery' }, 'idle', 'mystery')).toBe('ignore');
    expect(planModeSwitch({ mode: 'spell', pendingMode: 'mystery' }, 'idle', 'spell')).toBe('round');
  });

  for (const from of MODES) {
    for (const to of MODES) {
      if (from === to) continue;
      it(`${from} -> ${to}: a Mystery round being guessed is dropped, otherwise the round store decides`, () => {
        expect(planModeSwitch({ mode: from, pendingMode: null }, 'guessing', to)).toBe('drop-mystery');
        // While the outcome of a Mystery round shows, the tap waits (the round store is idle).
        for (const phase of ['idle', 'solved', 'reveal'] as const) {
          expect(planModeSwitch({ mode: from, pendingMode: null }, phase, to)).toBe('round');
        }
      });
    }
  }

  it('property: ignore exactly when the tapped mode is the shown mode', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...MODES),
        fc.constantFrom<GameMode | null>(null, ...MODES),
        fc.constantFrom(...PHASES),
        fc.constantFrom(...MODES),
        (mode, pendingMode, phase, tapped) => {
          const plan = planModeSwitch({ mode, pendingMode }, phase, tapped);
          expect(plan === 'ignore').toBe(tapped === shownMode({ mode, pendingMode }));
          if (plan === 'drop-mystery') expect(phase).toBe('guessing');
        },
      ),
      { numRuns: 100 },
    );
  });
});
