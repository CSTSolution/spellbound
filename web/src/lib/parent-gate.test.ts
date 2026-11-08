/**
 * Tests for parent-gate.ts. Properties: P-GATE-1, P-GATE-2.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { HOLD_MS, checkSum, holdState, makeSum } from './parent-gate.js';

describe('holdState', () => {
  it('unit: 1999 ms is not enough, 2000 ms passes, null resets', () => {
    expect(holdState(1000, 2999)).toEqual({ progress: 0.9995, passed: false });
    expect(holdState(1000, 3000)).toEqual({ progress: 1, passed: true });
    expect(holdState(null, 99999)).toEqual({ progress: 0, passed: false });
  });

  it('P-GATE-1: never passed before 2000 ms, always passed after; progress in [0,1] and non-decreasing', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1e12 }),
        fc.array(fc.integer({ min: 0, max: 5000 }), { minLength: 1, maxLength: 30 }),
        (pressedAt, offsets) => {
          const sorted = [...offsets].sort((x, y) => x - y);
          let last = -1;
          for (const off of sorted) {
            const s = holdState(pressedAt, pressedAt + off);
            expect(s.passed).toBe(off >= HOLD_MS);
            expect(s.progress).toBeGreaterThanOrEqual(0);
            expect(s.progress).toBeLessThanOrEqual(1);
            expect(s.progress).toBeGreaterThanOrEqual(last);
            last = s.progress;
          }
        },
      ),
    );
  });

  it('a clock that goes backwards never passes', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e9 }), fc.integer({ min: 1, max: 1e9 }), (t, back) => {
        expect(holdState(t, t - back)).toEqual({ progress: 0, passed: false });
      }),
    );
  });
});

describe('makeSum / checkSum', () => {
  it('P-GATE-2: numbers are in 12..29 and only the exact answer is accepted', () => {
    fc.assert(
      fc.property(fc.array(fc.double(), { minLength: 2, maxLength: 2 }), fc.string(), (values, guess) => {
        let i = 0;
        const sum = makeSum(() => values[i++] ?? 0);
        for (const n of [sum.a, sum.b]) {
          expect(Number.isInteger(n)).toBe(true);
          expect(n).toBeGreaterThanOrEqual(12);
          expect(n).toBeLessThanOrEqual(29);
        }
        expect(sum.answer).toBe(sum.a + sum.b);
        expect(checkSum(sum, String(sum.answer))).toBe(true);
        expect(checkSum(sum, ` ${sum.answer} `)).toBe(true);
        const t = guess.trim();
        const reads = /^[0-9]{1,4}$/.test(t) && Number.parseInt(t, 10) === sum.answer;
        expect(checkSum(sum, guess)).toBe(reads);
      }),
    );
  });

  it('rejects near misses and non-numbers', () => {
    const sum = { a: 12, b: 13, answer: 25 };
    for (const s of ['24', '26', '25.0', '2 5', '+25', '-25', '0x19', '', 'twenty-five', '25a']) {
      expect(checkSum(sum, s)).toBe(false);
    }
  });
});
