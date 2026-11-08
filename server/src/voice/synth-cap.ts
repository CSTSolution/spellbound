/**
 * Global cap on worker calls per UTC day (in memory; a restart resets it,
 * design D10). `reserve()` is called when a worker call is about to start;
 * it returns false, and counts nothing, once the cap is reached.
 *
 * Refs: VOICE-6.4.
 */

import { utcDay } from '../guards/budget.js';

export type SynthCap = {
  reserve(): boolean;
  /** Calls counted in the current UTC day. */
  readonly used: number;
};

export function createSynthCap(limit: number, now: () => number): SynthCap {
  let day = utcDay(now());
  let used = 0;

  const roll = (): void => {
    const today = utcDay(now());
    if (today !== day) {
      day = today;
      used = 0;
    }
  };

  return {
    reserve(): boolean {
      roll();
      if (used >= limit) return false;
      used += 1;
      return true;
    },
    get used(): number {
      roll();
      return used;
    },
  };
}
