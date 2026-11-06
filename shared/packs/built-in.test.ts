/**
 * Tests for shared/packs/built-in.ts
 *
 * Covers both example-based invariants and fast-check property-based tests.
 *
 * Property references (see design.md → "Module: shared/packs/built-in.ts"):
 *   P1  Every word and alternative survives clean() unchanged.
 *   P2  No duplicate words within a pack.
 *   P3  Every audioUrl equals packWordAudioUrl(word).
 *   P4  Every entry grades correct against itself and each alternative.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { BUILT_IN_PACKS, packWordAudioUrl } from './built-in.js';
import { clean } from '../logic/word-clean.js';
import { grade } from '../logic/grading.js';

// ---------------------------------------------------------------------------
// Stable IDs required by REQ-10.2
// ---------------------------------------------------------------------------

const REQUIRED_IDS = ['level-1', 'level-2', 'level-3', 'level-4', 'halloween'] as const;

// ---------------------------------------------------------------------------
// Example-based: structural invariants
// ---------------------------------------------------------------------------

describe('built-in packs — structure', () => {
  it('exports exactly 5 packs with the required REQ-10.2 IDs', () => {
    const ids = BUILT_IN_PACKS.map((p) => p.id);
    expect(ids).toHaveLength(5);
    for (const required of REQUIRED_IDS) {
      expect(ids).toContain(required);
    }
  });

  it('each pack has exactly 20 words', () => {
    for (const pack of BUILT_IN_PACKS) {
      expect(pack.words).toHaveLength(20);
    }
  });

  it('every pack has a non-empty title and a valid ageRange', () => {
    for (const pack of BUILT_IN_PACKS) {
      expect(pack.title.length).toBeGreaterThan(0);
      expect(typeof pack.ageRange.min).toBe('number');
      expect(typeof pack.ageRange.max).toBe('number');
      expect(pack.ageRange.max).toBeGreaterThanOrEqual(pack.ageRange.min);
    }
  });

  it('every word field is a non-empty lowercase string', () => {
    for (const pack of BUILT_IN_PACKS) {
      for (const entry of pack.words) {
        expect(entry.word.length).toBeGreaterThan(0);
        expect(entry.word).toBe(entry.word.toLowerCase());
      }
    }
  });

  it('every audioUrl is set (no undefined) on built-in entries', () => {
    for (const pack of BUILT_IN_PACKS) {
      for (const entry of pack.words) {
        expect(entry.audioUrl).toBeDefined();
      }
    }
  });
});

// ---------------------------------------------------------------------------
// Property P1: every word and alternative survives clean() unchanged
//
// clean() is the word-list cleaning function used to normalise OCR output.
// All built-in words must already be clean — if clean(word) !== word, the
// word contains characters or casing that the cleaner would strip.
// ---------------------------------------------------------------------------

describe('packs P1: every word and alternative survives clean() unchanged', () => {
  it('canonical words pass through clean() without change', () => {
    for (const pack of BUILT_IN_PACKS) {
      for (const entry of pack.words) {
        const cleaned = clean([entry.word]);
        expect(cleaned).toEqual([entry.word]);
      }
    }
  });

  it('alternative spellings pass through clean() without change', () => {
    for (const pack of BUILT_IN_PACKS) {
      for (const entry of pack.words) {
        for (const alt of entry.alternatives ?? []) {
          const cleaned = clean([alt]);
          expect(cleaned).toEqual([alt]);
        }
      }
    }
  });

  // fast-check exhaustive verification: same check driven by fc.constantFrom
  it('fast-check: all canonical words survive clean() (P1)', () => {
    const allWords = BUILT_IN_PACKS.flatMap((p) => p.words.map((e) => e.word));
    fc.assert(
      fc.property(fc.constantFrom(...allWords), (word) => {
        expect(clean([word])).toEqual([word]);
      }),
    );
  });

  it('fast-check: all alternatives survive clean() (P1)', () => {
    const allAlts = BUILT_IN_PACKS.flatMap((p) =>
      p.words.flatMap((e) => e.alternatives ?? []),
    );
    // Only run if there are alternatives to test
    if (allAlts.length === 0) return;
    fc.assert(
      fc.property(fc.constantFrom(...allAlts), (alt) => {
        expect(clean([alt])).toEqual([alt]);
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Property P2: no duplicate words within a pack
//
// "Duplicate" means two entries whose canonical word OR any alternative
// normalise to the same lowercase string as any other entry's canonical word.
// ---------------------------------------------------------------------------

describe('packs P2: no duplicate words within a pack', () => {
  it('canonical words are unique within each pack', () => {
    for (const pack of BUILT_IN_PACKS) {
      const seen = new Set<string>();
      for (const entry of pack.words) {
        const key = entry.word.toLowerCase();
        expect(seen.has(key), `Duplicate word "${entry.word}" in pack "${pack.id}"`).toBe(false);
        seen.add(key);
      }
    }
  });

  it('no alternative duplicates another entry\'s canonical word in the same pack', () => {
    for (const pack of BUILT_IN_PACKS) {
      // Build a set of all canonical words in this pack
      const canonicals = new Set(pack.words.map((e) => e.word.toLowerCase()));
      for (const entry of pack.words) {
        for (const alt of entry.alternatives ?? []) {
          const altLower = alt.toLowerCase();
          // An alternative must not be the same string as a *different* entry's canonical word
          const isDifferentEntryCanonical =
            canonicals.has(altLower) && altLower !== entry.word.toLowerCase();
          expect(
            isDifferentEntryCanonical,
            `Alternative "${alt}" in "${entry.word}" shadows another canonical in pack "${pack.id}"`,
          ).toBe(false);
        }
      }
    }
  });

  // fast-check: property-level uniqueness check per pack
  it('fast-check: picking any two distinct indices gives distinct canonical words (P2)', () => {
    for (const pack of BUILT_IN_PACKS) {
      const n = pack.words.length;
      if (n < 2) continue;
      fc.assert(
        fc.property(
          fc.integer({ min: 0, max: n - 1 }),
          fc.integer({ min: 0, max: n - 1 }),
          (i, j) => {
            if (i === j) return; // same entry, skip
            const wi = pack.words[i]?.word;
            const wj = pack.words[j]?.word;
            expect(wi).not.toBe(wj);
          },
        ),
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Property P3: every audioUrl equals packWordAudioUrl(word)
//
// Ensures the data was built with the correct URL formula and hasn't drifted.
// ---------------------------------------------------------------------------

describe('packs P3: every audioUrl equals packWordAudioUrl(word)', () => {
  it('all audioUrl values match the formula', () => {
    for (const pack of BUILT_IN_PACKS) {
      for (const entry of pack.words) {
        const expected = packWordAudioUrl(entry.word);
        expect(entry.audioUrl).toBe(expected);
      }
    }
  });

  it('fast-check: packWordAudioUrl formula is /audio/words/<word>.mp3 (P3)', () => {
    const allWords = BUILT_IN_PACKS.flatMap((p) => p.words.map((e) => e.word));
    fc.assert(
      fc.property(fc.constantFrom(...allWords), (word) => {
        expect(packWordAudioUrl(word)).toBe(`/audio/words/${word}.mp3`);
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Property P4: every entry grades correct against itself and each alternative
//
// This confirms the data is self-consistent: each word and all its listed
// alternatives are accepted by the same grader.
// ---------------------------------------------------------------------------

describe('packs P4: every entry grades correct against itself and each alternative', () => {
  it('canonical word grades as correct against its own entry', () => {
    for (const pack of BUILT_IN_PACKS) {
      for (const entry of pack.words) {
        const result = grade(entry.word, entry);
        expect(result.outcome).toBe('correct');
      }
    }
  });

  it('each alternative grades as correct against its parent entry', () => {
    for (const pack of BUILT_IN_PACKS) {
      for (const entry of pack.words) {
        for (const alt of entry.alternatives ?? []) {
          const result = grade(alt, entry);
          expect(result.outcome).toBe('correct');
        }
      }
    }
  });

  it('canonical word in UPPER CASE grades as correct (case-insensitive)', () => {
    for (const pack of BUILT_IN_PACKS) {
      for (const entry of pack.words) {
        const result = grade(entry.word.toUpperCase(), entry);
        expect(result.outcome).toBe('correct');
      }
    }
  });

  // fast-check: property-level version — pick any entry, grade with the canonical word
  it('fast-check: canonical word always grades correct against own entry (P4)', () => {
    const allEntries = BUILT_IN_PACKS.flatMap((p) => p.words);
    fc.assert(
      fc.property(fc.constantFrom(...allEntries), (entry) => {
        expect(grade(entry.word, entry).outcome).toBe('correct');
      }),
    );
  });

  // fast-check: property-level version — pick any entry that has alternatives, grade with first alt
  it('fast-check: first alternative always grades correct against own entry (P4)', () => {
    const entriesWithAlts = BUILT_IN_PACKS.flatMap((p) =>
      p.words.filter((e) => (e.alternatives?.length ?? 0) > 0),
    );
    if (entriesWithAlts.length === 0) return;
    fc.assert(
      fc.property(fc.constantFrom(...entriesWithAlts), (entry) => {
        const alt = entry.alternatives![0]!;
        expect(grade(alt, entry).outcome).toBe('correct');
      }),
    );
  });
});
