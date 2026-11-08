/**
 * word-bag.test.ts — Tests for the shuffled word bag (properties P12 and P13).
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { createBag, drawWord } from './word-bag.js';
import type { WordBag } from './word-bag.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A random source that cycles through the given values. */
function cycle(values: readonly number[]): () => number {
  let i = 0;
  return () => {
    const v = values[i % values.length] ?? 0;
    i += 1;
    return v;
  };
}

function drawMany(bag: WordBag, random: () => number, n: number): { bag: WordBag; words: (string | null)[] } {
  let b = bag;
  const words: (string | null)[] = [];
  for (let i = 0; i < n; i += 1) {
    const r = drawWord(b, random);
    b = r.bag;
    words.push(r.word);
  }
  return { bag: b, words };
}

// ---------------------------------------------------------------------------
// Unit tests
// ---------------------------------------------------------------------------

describe('createBag', () => {
  it('keeps the first spelling of words that differ only by case', () => {
    const bag = createBag(['Cat', 'dog', 'cat', 'DOG', 'hat']);
    expect(bag.words).toEqual(['Cat', 'dog', 'hat']);
    expect(bag.queue).toEqual([]);
    expect(bag.last).toBeNull();
  });
});

describe('drawWord', () => {
  it('draws every word of a 3-word pack once in each bag over 9 draws', () => {
    const { words } = drawMany(createBag(['cat', 'dog', 'hat']), cycle([0.1, 0.7, 0.4, 0.9, 0.2]), 9);
    for (let i = 0; i < 9; i += 3) {
      expect(words.slice(i, i + 3).sort()).toEqual(['cat', 'dog', 'hat']);
    }
  });

  it('swaps when a new shuffle starts with the last word', () => {
    // A source of 0 always picks index 0, so the shuffle of [a, b, c] is [b, c, a]:
    // i=2: swap(2,0) -> [c,b,a]; i=1: swap(1,0) -> [b,c,a]. First draw: b.
    const zero = (): number => 0;
    const first = drawWord(createBag(['a', 'b', 'c']), zero);
    expect(first.word).toBe('b');
    const second = drawWord(first.bag, zero);
    const third = drawWord(second.bag, zero);
    expect([first.word, second.word, third.word]).toEqual(['b', 'c', 'a']);
    // The next shuffle would start with 'b' again; 'a' was drawn last so no swap is needed.
    // Force the case: make the last drawn word equal to the shuffle's first word.
    const forced: WordBag = { words: ['a', 'b', 'c'], queue: [], last: 'b' };
    const r = drawWord(forced, zero);
    expect(r.word).not.toBe('b');
    expect(r.word).toBe('a'); // the first word was swapped with the last word of the shuffle
  });

  it('a pack with one word gives that word every time', () => {
    const { words } = drawMany(createBag(['solo']), cycle([0.5]), 4);
    expect(words).toEqual(['solo', 'solo', 'solo', 'solo']);
  });

  it('an empty pack gives null and the same bag', () => {
    const bag = createBag([]);
    const r = drawWord(bag, cycle([0.5]));
    expect(r.word).toBeNull();
    expect(r.bag).toBe(bag);
  });

  it('treats 0, just under 1, 1, NaN, Infinity and negatives as valid random values', () => {
    const under = 1 - Number.EPSILON;
    for (const v of [0, under, 1, NaN, Infinity, -Infinity, -1, 2]) {
      const { words } = drawMany(createBag(['a', 'b', 'c', 'd']), () => v, 8);
      expect(words.slice(0, 4).sort()).toEqual(['a', 'b', 'c', 'd']);
      expect(words.slice(4, 8).sort()).toEqual(['a', 'b', 'c', 'd']);
    }
  });

  it('gives the same draws for the same random source', () => {
    const run = (): (string | null)[] => drawMany(createBag(['a', 'b', 'c', 'd', 'e']), cycle([0.3, 0.8, 0.1]), 15).words;
    expect(run()).toEqual(run());
  });

  it('does not change the bag it is given', () => {
    const bag = createBag(['a', 'b']);
    drawWord(bag, cycle([0.2]));
    expect(bag.queue).toEqual([]);
    expect(bag.last).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const arbPack = fc
  .uniqueArray(fc.stringMatching(/^[a-z]{1,6}$/), { minLength: 1, maxLength: 12 })
  .chain((words) =>
    // Add case duplicates of some words.
    fc.array(fc.nat(Math.max(0, words.length - 1)), { maxLength: 6 }).map((idx) => [
      ...words,
      ...idx.map((i) => (words[i] ?? 'x').toUpperCase()),
    ]),
  );

const arbRandom: fc.Arbitrary<() => number> = fc.oneof(
  fc.array(fc.double({ min: 0, max: 1, noNaN: true, maxExcluded: true }), { minLength: 1, maxLength: 30 }).map(cycle),
  fc.constant((): number => 0),
  fc.constant((): number => 1 - Number.EPSILON),
  fc.constant((): number => 1),
  fc.constant((): number => NaN),
  fc.constant((): number => -1),
);

// ---------------------------------------------------------------------------
// P12 — each word once per bag
// ---------------------------------------------------------------------------

describe('P12: each word once per bag', () => {
  it('the first n draws, and each following n, are a permutation of the distinct words', () => {
    fc.assert(
      fc.property(arbPack, arbRandom, (pack, random) => {
        const bag = createBag(pack);
        const n = bag.words.length;
        const { words } = drawMany(bag, random, n * 3);
        for (let b = 0; b < 3; b += 1) {
          expect(words.slice(b * n, (b + 1) * n).sort()).toEqual([...bag.words].sort());
        }
      }),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// P13 — no repeat in a row
// ---------------------------------------------------------------------------

describe('P13: no repeat in a row', () => {
  it('for 2 or more words no two consecutive draws are equal, also across bags', () => {
    fc.assert(
      fc.property(arbPack, arbRandom, (pack, random) => {
        const bag = createBag(pack);
        fc.pre(bag.words.length >= 2);
        const { words } = drawMany(bag, random, bag.words.length * 3);
        for (let i = 1; i < words.length; i += 1) {
          expect(words[i]).not.toBe(words[i - 1]);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('one word repeats; an empty pack gives null and the bag is unchanged', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[a-z]{1,6}$/), arbRandom, (word, random) => {
        const { words } = drawMany(createBag([word]), random, 5);
        expect(words).toEqual([word, word, word, word, word]);
      }),
    );
    fc.assert(
      fc.property(arbRandom, (random) => {
        const bag = createBag([]);
        const { bag: after, words } = drawMany(bag, random, 4);
        expect(words).toEqual([null, null, null, null]);
        expect(after).toBe(bag);
      }),
    );
  });

  it('the same arguments give the same draws', () => {
    fc.assert(
      fc.property(arbPack, fc.array(fc.double({ min: 0, max: 1, noNaN: true, maxExcluded: true }), { minLength: 1, maxLength: 20 }), (pack, values) => {
        const a = drawMany(createBag(pack), cycle(values), 20).words;
        const b = drawMany(createBag(pack), cycle(values), 20).words;
        expect(a).toEqual(b);
      }),
      { numRuns: 100 },
    );
  });
});
