/**
 * Tests for shared/logic/word-list.ts
 * Properties: P-FIN-1, P-FIN-2, P-FIN-3.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { KID_BLOCKLIST, isBlocked } from '../safety/blocklist.js';
import { MAX_WORDS, STRICT_WORD_RE, finaliseWords } from './word-list.js';
import { clean } from './word-clean.js';

const rawListArb = fc.array(fc.string({ maxLength: 40 }), { maxLength: 80 });

function isSubsequence(sub: string[], full: string[]): boolean {
  let i = 0;
  for (const item of full) {
    if (i < sub.length && sub[i] === item) i++;
  }
  return i === sub.length;
}

describe('finaliseWords — properties', () => {
  it('P-FIN-1: output is clean, not blocked, at most 40, and idempotent', () => {
    fc.assert(
      fc.property(rawListArb, (input) => {
        const out = finaliseWords(input);
        for (const w of out) {
          expect(w).toMatch(/^[a-z'-]+$/);
          expect(w.length).toBeGreaterThan(0);
          expect(isBlocked(w)).toBe(false);
        }
        expect(out.length).toBeLessThanOrEqual(MAX_WORDS);
        expect(finaliseWords(out)).toEqual(out);
      }),
    );
  });

  it('P-FIN-2: a blocked word never survives, whatever its case or punctuation', () => {
    const blockedArb = fc.constantFrom(...KID_BLOCKLIST);
    const decorate = (word: string, upper: boolean, sep: string): string => {
      const w = upper ? word.toUpperCase() : word;
      return w.split('').join(sep);
    };
    fc.assert(
      fc.property(
        blockedArb,
        fc.boolean(),
        fc.constantFrom('', '-', "'"),
        rawListArb,
        rawListArb,
        (b, upper, sep, before, after) => {
          const input = [...before, decorate(b, upper, sep), ...after];
          const out = finaliseWords(input);
          expect(out.some((w) => isBlocked(w))).toBe(false);
          expect(out).not.toContain(b);
        },
      ),
    );
  });

  it('P-FIN-3: output is a subsequence of clean(input)', () => {
    fc.assert(
      fc.property(rawListArb, (input) => {
        expect(isSubsequence(finaliseWords(input), clean(input))).toBe(true);
      }),
    );
  });
});

describe('finaliseWords — examples', () => {
  it('handles an empty input', () => {
    expect(finaliseWords([])).toEqual([]);
  });

  it('caps a 500-word input at 40', () => {
    // Unique words: "q" + index written with letters a-j instead of digits.
    const toLetters = (n: number): string =>
      String(n)
        .split('')
        .map((d) => String.fromCharCode(97 + Number(d)))
        .join('');
    const input = Array.from({ length: 500 }, (_, i) => `q${toLetters(i)}`);
    const out = finaliseWords(input);
    expect(out.length).toBe(MAX_WORDS);
    expect(out[0]).toBe('qa');
  });

  it('removes blocked words and keeps the rest in order', () => {
    expect(finaliseWords(['Cat', 'SHIT', 'dog'])).toEqual(['cat', 'dog']);
  });
});

describe('STRICT_WORD_RE', () => {
  it('accepts short lowercase words and rejects other shapes', () => {
    expect(STRICT_WORD_RE.test("don't")).toBe(true);
    expect(STRICT_WORD_RE.test('well-known')).toBe(true);
    expect(STRICT_WORD_RE.test('Cat')).toBe(false);
    expect(STRICT_WORD_RE.test('-cat')).toBe(false);
    expect(STRICT_WORD_RE.test('a'.repeat(21))).toBe(false);
    expect(STRICT_WORD_RE.test('')).toBe(false);
  });
});
