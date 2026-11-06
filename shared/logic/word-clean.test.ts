/**
 * Tests for shared/logic/word-clean.ts
 *
 * Property-based tests (P1–P5) use fast-check.
 * Example-based tests cover edge cases.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { clean } from './word-clean.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Valid clean-word pattern: only letters/apostrophe/hyphen, at least one letter. */
const CLEAN_WORD_RE = /^[a-z'\-]+$/;
const HAS_LETTER_RE = /[a-z]/;

/** Arbitrary for a single string that may contain anything (including noise). */
const noisyStringArb = fc.string({ minLength: 0, maxLength: 50 });

/** Arbitrary for an array of noisy strings. */
const noisyArrayArb = fc.array(noisyStringArb, { minLength: 0, maxLength: 30 });

// ---------------------------------------------------------------------------
// Property-based tests
// ---------------------------------------------------------------------------

describe('word-clean — property-based', () => {
  it("word-clean P1: every string in output matches /^[a-z'\\-]+$/ and contains a letter", () => {
    fc.assert(
      fc.property(noisyArrayArb, (words) => {
        const result = clean(words);
        for (const w of result) {
          expect(CLEAN_WORD_RE.test(w)).toBe(true);
          // Every output word must contain at least one letter.
          expect(HAS_LETTER_RE.test(w)).toBe(true);
        }
      }),
    );
  });

  it('word-clean P2: no empty strings in output', () => {
    fc.assert(
      fc.property(
        // Include arrays that explicitly contain empty strings.
        fc.array(
          fc.oneof(noisyStringArb, fc.constant(''), fc.constant('   ')),
          { minLength: 0, maxLength: 30 },
        ),
        (words) => {
          const result = clean(words);
          for (const w of result) {
            expect(w.length).toBeGreaterThan(0);
          }
        },
      ),
    );
  });

  it('word-clean P3: idempotent — clean(clean(input)) deep-equals clean(input)', () => {
    fc.assert(
      fc.property(noisyArrayArb, (words) => {
        const once = clean(words);
        const twice = clean(once);
        expect(twice).toEqual(once);
      }),
    );
  });

  it('word-clean P4: input with no letter characters produces empty output', () => {
    // Strings with no [A-Za-z]: digits, symbols, whitespace, hyphens, apostrophes only.
    const nonLetterStringArb = fc.stringMatching(/^[^A-Za-z]*$/);
    const nonLetterArrayArb = fc.array(nonLetterStringArb, {
      minLength: 1,
      maxLength: 20,
    });

    fc.assert(
      fc.property(nonLetterArrayArb, (words) => {
        expect(clean(words)).toEqual([]);
      }),
    );
  });

  it('word-clean P5: output length ≤ input length (cleaning never adds words)', () => {
    fc.assert(
      fc.property(noisyArrayArb, (words) => {
        expect(clean(words).length).toBeLessThanOrEqual(words.length);
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Example-based edge-case tests
// ---------------------------------------------------------------------------

describe('word-clean — examples', () => {
  it('empty array returns empty array', () => {
    expect(clean([])).toEqual([]);
  });

  it('strips leading/trailing spaces', () => {
    expect(clean(['  hello  '])).toEqual(['hello']);
  });

  it('removes strings that are only whitespace', () => {
    expect(clean(['   ', '\t', '\n'])).toEqual([]);
  });

  it('strips digits and punctuation', () => {
    // "c4t!" → strip non-allowed chars → "ct"
    expect(clean(['c4t!'])).toEqual(['ct']);
  });

  it('preserves apostrophes in contractions', () => {
    expect(clean(["it's"])).toEqual(["it's"]);
    expect(clean(["don't"])).toEqual(["don't"]);
  });

  it('preserves hyphens in compound words', () => {
    expect(clean(['well-known'])).toEqual(['well-known']);
  });

  it('lowercases output', () => {
    expect(clean(['Hello', 'WORLD'])).toEqual(['hello', 'world']);
  });

  it('deduplicates case-insensitively, preserving first occurrence', () => {
    expect(clean(['Cat', 'cat', 'CAT'])).toEqual(['cat']);
    expect(clean(['Colour', 'color', 'colour'])).toEqual(['colour', 'color']);
  });

  it('strips pure-digit strings that become empty after stripping', () => {
    // "123" → stripped to "" → removed
    expect(clean(['123'])).toEqual([]);
  });

  it('strips characters but keeps valid ones: "he110" → "he"', () => {
    // digits stripped, leaving "he"
    expect(clean(['he110'])).toEqual(['he']);
  });

  it('strips OCR noise while keeping real words', () => {
    // Simulate a noisy OCR line: "  2. Cat\n" → "cat"
    expect(clean(['  2. Cat\n'])).toEqual(['cat']);
  });

  it('returns [] for array of only empty strings', () => {
    expect(clean(['', '', ''])).toEqual([]);
  });

  it('strings with only hyphens or apostrophes (no letters) are removed', () => {
    // "-" and "---" have no letters → removed
    expect(clean(['-', '---', "'''"])).toEqual([]);
  });

  it('mixed valid and invalid in one batch', () => {
    const input = ['  2. Cat\n', '!!!', 'DOG', '', 'cat', '   '];
    // "cat" from "Cat", then "dog" from "DOG"; "cat" duplicate skipped
    expect(clean(input)).toEqual(['cat', 'dog']);
  });

  it('word with leading/trailing hyphens is preserved (hyphens are valid chars)', () => {
    // "-hello-" → strip disallowed: "-hello-" unchanged → lowercase → "-hello-"
    // Contains a letter so it stays.
    expect(clean(['-hello-'])).toEqual(['-hello-']);
  });
});
