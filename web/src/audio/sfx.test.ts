/**
 * sfx.test.ts — The two Mystery Word recipes are gentle and short
 * (mystery-word task 10, MYST-3.2, MYST-4.1).
 */

import { describe, expect, it } from 'vitest';
import { SFX_RECIPES, sfxFound, sfxSpook } from './sfx.js';
import type { MinimalAudioContext } from './sfx.js';

type Recording = {
  oscillators: number;
  stops: number[];
  frequencies: number[];
  peaks: number[];
};

function makeCtx(): { ctx: MinimalAudioContext; rec: Recording } {
  const rec: Recording = { oscillators: 0, stops: [], frequencies: [], peaks: [] };
  const param = (onValue?: (v: number) => void) => {
    const p = {
      setValueAtTime: (v: number, _t: number) => {
        onValue?.(v);
        return p;
      },
      linearRampToValueAtTime: (v: number, _t: number) => {
        onValue?.(v);
        return p;
      },
      exponentialRampToValueAtTime: (v: number, _t: number) => {
        onValue?.(v);
        return p;
      },
    };
    return p;
  };
  const ctx = {
    currentTime: 0,
    destination: {} as AudioDestinationNode,
    createOscillator: () => {
      rec.oscillators += 1;
      return {
        type: 'sine',
        frequency: param((v) => rec.frequencies.push(v)),
        connect: () => ({}),
        start: () => undefined,
        stop: (t: number) => {
          rec.stops.push(t);
        },
      } as unknown as OscillatorNode;
    },
    createGain: () =>
      ({
        gain: param((v) => rec.peaks.push(v)),
        connect: () => ({}),
      }) as unknown as GainNode,
  } satisfies MinimalAudioContext;
  return { ctx, rec };
}

describe('Mystery Word sound recipes', () => {
  for (const [name, recipe] of [
    ['found', sfxFound],
    ['spook', sfxSpook],
  ] as const) {
    it(`${name} schedules at least one oscillator, stays under 0.5 s and is gentle`, () => {
      const { ctx, rec } = makeCtx();
      recipe(ctx);
      expect(rec.oscillators).toBeGreaterThanOrEqual(1);
      expect(rec.stops.length).toBeGreaterThanOrEqual(1);
      expect(Math.max(...rec.stops)).toBeLessThan(0.5);
      expect(Math.max(...rec.peaks)).toBeLessThanOrEqual(0.3); // low gain
      expect(Math.min(...rec.frequencies)).toBeGreaterThanOrEqual(200); // no low rumble
    });
  }

  it('are registered under their names', () => {
    expect(SFX_RECIPES.found).toBe(sfxFound);
    expect(SFX_RECIPES.spook).toBe(sfxSpook);
  });
});
