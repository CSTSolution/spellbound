/**
 * Tests for shared/logic/grading.ts
 *
 * Property-based tests (P1–P6) use fast-check.
 * Example-based tests cover edge cases.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { grade, normalise } from './grading.js';
import type { WordEntry } from '../types/index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Arbitrary for a simple word-like string (only letters, 1–20 chars). */
const wordArb = fc.stringMatching(/^[A-Za-z]{1,20}$/);

/** Build a WordEntry from a canonical word and optional alternatives. */
function entry(word: string, alternatives?: string[]): WordEntry {
  return alternatives !== undefined ? { word, alternatives } : { word };
}

// ---------------------------------------------------------------------------
// Property-based tests
// ---------------------------------------------------------------------------

describe('grading — property-based', () => {
  it('grading P1: grade is case-insensitive for the canonical word', () => {
    fc.assert(
      fc.property(wordArb, (word) => {
        const e = entry(word);
        const result = grade(word.toUpperCase(), e);
        expect(result.outcome).toBe('correct');
      }),
    );
  });

  it('grading P2: surrounding whitespace is ignored (1–5 spaces each side)', () => {
    fc.assert(
      fc.property(
        wordArb,
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 1, max: 5 }),
        (word, leading, trailing) => {
          const padded = ' '.repeat(leading) + word + ' '.repeat(trailing);
          const result = grade(padded, entry(word));
          expect(result.outcome).toBe('correct');
        },
      ),
    );
  });

  it('grading P3: internal spaces are NOT collapsed — "h e l l o" ≠ "hello"', () => {
    // normalise collapses runs of whitespace to one space but does NOT remove
    // internal spaces, so a spaced-out string differs from a compact one.
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z]{2,10}$/),
        (word) => {
          // Build an attempt that inserts a space between every character.
          const spaced = word.split('').join(' ');
          // They should only be equal if the original word is 1 char
          // (edge: "a" spaced is still "a").
          if (word.length > 1) {
            expect(normalise(spaced)).not.toBe(normalise(word));
          }
        },
      ),
    );
  });

  it('grading P4: any accepted alternative is treated as correct', () => {
    fc.assert(
      fc.property(
        wordArb,
        fc.array(wordArb, { minLength: 1, maxLength: 5 }),
        fc.integer({ min: 0, max: 4 }),
        (word, alts, idx) => {
          const pickedAlt = alts[idx % alts.length] as string;
          const e = entry(word, alts);
          const result = grade(pickedAlt, e);
          expect(result.outcome).toBe('correct');
        },
      ),
    );
  });

  it('grading P5: a string differing from all targets returns incorrect', () => {
    fc.assert(
      fc.property(
        wordArb,
        fc.array(wordArb, { minLength: 0, maxLength: 3 }),
        (word, alts) => {
          // Build an attempt that cannot match: append a digit so it differs.
          const attempt = word + '1';
          const e = entry(word, alts);
          const result = grade(attempt, e);
          // normalise lowercases, but digit makes it not equal to any target
          expect(result.outcome).toBe('incorrect');
        },
      ),
    );
  });

  it('grading P6: normalise is idempotent — normalise(normalise(s)) === normalise(s)', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        expect(normalise(normalise(s))).toBe(normalise(s));
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Example-based edge-case tests
// ---------------------------------------------------------------------------

describe('grading — examples', () => {
  it('empty attempt is incorrect (unless word is empty)', () => {
    expect(grade('', entry('cat')).outcome).toBe('incorrect');
  });

  it('empty word and empty attempt are both normalised to "" and match', () => {
    // This is a degenerate case but the function should be stable.
    expect(grade('', entry('')).outcome).toBe('correct');
  });

  it('grades correctly with accented letters preserved in normalised form', () => {
    // "café" normalised is "café"; attempt "CAFÉ" normalises to "café" — matches.
    expect(grade('CAFÉ', entry('café')).outcome).toBe('correct');
    // "cafe" (no accent) does NOT match "café".
    expect(grade('cafe', entry('café')).outcome).toBe('incorrect');
  });

  it('colour / color: accepts British spelling as alternative', () => {
    const colourEntry = entry('color', ['colour']);
    expect(grade('colour', colourEntry).outcome).toBe('correct');
    expect(grade('color', colourEntry).outcome).toBe('correct');
    expect(grade('COLOUR', colourEntry).outcome).toBe('correct');
    expect(grade('COLOR', colourEntry).outcome).toBe('correct');
    expect(grade('coloUr', colourEntry).outcome).toBe('correct');
  });

  it('normalised value is returned in GradeResult', () => {
    const result = grade('  HELLO  ', entry('hello'));
    expect(result.normalised).toBe('hello');
  });

  it('extra internal space makes answer incorrect', () => {
    // "hel lo" normalises to "hel lo" (one space preserved), ≠ "hello"
    expect(grade('hel lo', entry('hello')).outcome).toBe('incorrect');
  });

  it('tabs and newlines are treated as whitespace', () => {
    // Leading/trailing whitespace of any kind is trimmed.
    expect(grade('\thello\n', entry('hello')).outcome).toBe('correct');
  });

  it('alternative takes precedence even when canonical does not match', () => {
    const e = entry('practice', ['practise']);
    expect(grade('practise', e).outcome).toBe('correct');
    expect(grade('practice', e).outcome).toBe('correct');
    expect(grade('practiss', e).outcome).toBe('incorrect');
  });
});
