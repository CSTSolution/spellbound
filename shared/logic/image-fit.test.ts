/**
 * Tests for shared/logic/image-fit.ts
 * Property: P-FIT-1.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { fitWithin } from './image-fit.js';

const MAX = 1600;

describe('fitWithin — properties', () => {
  it('P-FIT-1: bounded, never upscales, keeps aspect ratio within 1 px', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20000 }), fc.integer({ min: 1, max: 20000 }), (w, h) => {
        const out = fitWithin(w, h, MAX);
        expect(out.w).toBeGreaterThanOrEqual(1);
        expect(out.h).toBeGreaterThanOrEqual(1);
        expect(Math.max(out.w, out.h)).toBeLessThanOrEqual(MAX);
        if (Math.max(w, h) <= MAX) {
          expect(out).toEqual({ w, h });
        } else {
          const scale = MAX / Math.max(w, h);
          expect(Math.abs(out.w - w * scale)).toBeLessThanOrEqual(1);
          expect(Math.abs(out.h - h * scale)).toBeLessThanOrEqual(1);
        }
      }),
    );
  });
});

describe('fitWithin — examples', () => {
  it('scales 4000x3000', () => {
    expect(fitWithin(4000, 3000, MAX)).toEqual({ w: 1600, h: 1200 });
  });
  it('keeps 1600x1600', () => {
    expect(fitWithin(1600, 1600, MAX)).toEqual({ w: 1600, h: 1600 });
  });
  it('does not upscale 800x600', () => {
    expect(fitWithin(800, 600, MAX)).toEqual({ w: 800, h: 600 });
  });
  it('keeps the short side at least 1 for 1x5000', () => {
    expect(fitWithin(1, 5000, MAX)).toEqual({ w: 1, h: 1600 });
  });
});
