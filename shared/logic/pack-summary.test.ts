/**
 * Tests for shared/logic/pack-summary.ts (PV-P1 to PV-P4, PV-P9).
 * References are written from the requirements, not copied from the code.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { summarisePack, TRICKY_LIST_MAX } from './pack-summary.js';
import { classifyCard, type Mastery } from './mastery.js';
import { DAY_MS } from './srs.js';
import type { SrsCard } from '../types/index.js';

const NOW = 1_700_000_000_000;
const WEEK = 7 * DAY_MS;

function card(word: string, over: Partial<SrsCard> = {}): SrsCard {
  return {
    packId: 'p',
    word,
    intervalDays: 3,
    easeFactor: 2.5,
    dueAt: NOW + DAY_MS,
    streak: 1,
    ...over,
  };
}

const mastered = (w: string, over: Partial<SrsCard> = {}): SrsCard => card(w, { streak: 5, ...over });
const learning = (w: string, over: Partial<SrsCard> = {}): SrsCard => card(w, { streak: 1, ...over });
const tricky = (w: string, missedAgo: number, over: Partial<SrsCard> = {}): SrsCard =>
  card(w, { streak: 0, lastMissedAt: NOW - missedAgo, ...over });

describe('summarisePack — examples', () => {
  it('an empty pack gives zeros', () => {
    expect(summarisePack([], [], NOW)).toEqual({
      total: 0,
      counts: { mastered: 0, learning: 0, tricky: 0, new: 0 },
      tricky: [],
      trickyMore: 0,
      practisedThisWeek: 0,
    });
  });

  it('a pack with no cards is all "new"', () => {
    const s = summarisePack(['a', 'b', 'c'], [], NOW);
    expect(s.total).toBe(3);
    expect(s.counts).toEqual({ mastered: 0, learning: 0, tricky: 0, new: 3 });
    expect(s.tricky).toEqual([]);
    expect(s.practisedThisWeek).toBe(0);
  });

  it('one word of each label', () => {
    const s = summarisePack(
      ['m', 'l', 't', 'n'],
      [mastered('m'), learning('l'), tricky('t', DAY_MS)],
      NOW,
    );
    expect(s.counts).toEqual({ mastered: 1, learning: 1, tricky: 1, new: 1 });
    expect(s.tricky).toEqual(['t']);
    expect(s.trickyMore).toBe(0);
  });

  it('a word listed twice is counted once', () => {
    const s = summarisePack(['a', 'a', 'b'], [mastered('a')], NOW);
    expect(s.total).toBe(2);
    expect(s.counts).toEqual({ mastered: 1, learning: 0, tricky: 0, new: 1 });
  });

  it('cards for words that are not in the pack are ignored', () => {
    const s = summarisePack(['a'], [mastered('zzz'), tricky('yyy', DAY_MS)], NOW);
    expect(s.counts).toEqual({ mastered: 0, learning: 0, tricky: 0, new: 1 });
    expect(s.tricky).toEqual([]);
  });

  it('the last of several cards for one word is used', () => {
    const s = summarisePack(['a'], [mastered('a'), learning('a')], NOW);
    expect(s.counts.learning).toBe(1);
    expect(s.counts.mastered).toBe(0);
  });

  it('10 tricky words are all listed; 12 give 10 and "2 more"', () => {
    const words12 = Array.from({ length: 12 }, (_, i) => `w${i}`);
    const cards12 = words12.map((w, i) => tricky(w, (i + 1) * 1000));
    const s12 = summarisePack(words12, cards12, NOW);
    expect(s12.tricky).toHaveLength(TRICKY_LIST_MAX);
    expect(s12.trickyMore).toBe(2);
    expect(s12.counts.tricky).toBe(12);

    const s10 = summarisePack(words12.slice(0, 10), cards12.slice(0, 10), NOW);
    expect(s10.tricky).toHaveLength(10);
    expect(s10.trickyMore).toBe(0);
  });

  it('tricky words: most recent miss first, ties by pack order, no lastMissedAt last', () => {
    const words = ['old', 'tieA', 'recent', 'tieB', 'byEase'];
    const cards = [
      tricky('old', 5 * DAY_MS),
      tricky('tieA', 2 * DAY_MS),
      tricky('recent', 1000),
      tricky('tieB', 2 * DAY_MS),
      card('byEase', { easeFactor: 1.5, streak: 4 }),
    ];
    expect(summarisePack(words, cards, NOW).tricky).toEqual(['recent', 'tieA', 'tieB', 'old', 'byEase']);
  });

  it('week boundaries: 7 days ago no, 7 days minus 1 ms yes, now yes, now+1 no, absent no, NaN no', () => {
    const at = (seen: number | undefined): number =>
      summarisePack(['a'], [card('a', seen === undefined ? {} : { lastSeenAt: seen })], NOW).practisedThisWeek;
    expect(at(NOW - WEEK)).toBe(0);
    expect(at(NOW - WEEK + 1)).toBe(1);
    expect(at(NOW)).toBe(1);
    expect(at(NOW + 1)).toBe(0);
    expect(at(undefined)).toBe(0);
    expect(at(NaN)).toBe(0);
    expect(at(Infinity)).toBe(0);
  });

  it('does not change its arguments', () => {
    const words = ['b', 'a', 'a'];
    const cards = [tricky('a', 1000), mastered('b')];
    const wordsCopy = structuredClone(words);
    const cardsCopy = structuredClone(cards);
    summarisePack(words, cards, NOW);
    expect(words).toEqual(wordsCopy);
    expect(cards).toEqual(cardsCopy);
  });
});

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const wordArb = fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n', 'o');
const nowArb = fc.integer({ min: 10 * WEEK, max: 2_000_000_000_000 });

/** Cards for `word`, with offsets relative to `now` so boundaries are hit often. */
function cardArbFor(word: string, now: number): fc.Arbitrary<SrsCard> {
  const timeArb = fc.oneof(
    fc.constant(undefined),
    fc.constant(0),
    fc.integer({ min: 1, max: 30 }).map((d) => now - d * DAY_MS),
    fc.constantFrom(now, now + 1, now - WEEK, now - WEEK + 1, now - WEEK - 1, now + DAY_MS),
    fc.constant(NaN),
  );
  return fc
    .record({
      intervalDays: fc.integer({ min: 0, max: 400 }),
      easeFactor: fc.oneof(
        fc.integer({ min: 130, max: 250 }).map((e) => e / 100),
        fc.constantFrom(1.9999999999999998, 2.0999999999999996, 1.99, 2.0),
      ),
      streak: fc.integer({ min: 0, max: 20 }),
      missed: timeArb,
      seen: timeArb,
    })
    .map(({ missed, seen, ...rest }) => {
      const c: SrsCard = { packId: 'p', word, dueAt: 0, ...rest };
      if (missed !== undefined && !Number.isNaN(missed)) c.lastMissedAt = missed;
      if (seen !== undefined) c.lastSeenAt = seen;
      return c;
    });
}

/** now, a pack (0..15 words, may repeat), cards (0..2 per word, plus foreign cards). */
const scenarioArb = nowArb.chain((now) =>
  fc
    .tuple(
      fc.array(wordArb, { maxLength: 15 }),
      fc.array(
        wordArb.chain((w) => cardArbFor(w, now)),
        { maxLength: 25 },
      ),
      fc.array(cardArbFor('zz-foreign', now), { maxLength: 3 }),
    )
    .map(([words, cards, foreign]) => ({ now, words, cards: [...cards, ...foreign] })),
);

/** Last card per word, as the requirements say. */
function lastCards(cards: readonly SrsCard[]): Map<string, SrsCard> {
  const m = new Map<string, SrsCard>();
  for (const c of cards) m.set(c.word, c);
  return m;
}

describe('summarisePack — properties', () => {
  it('PV-P1: the four counts are whole numbers that add up to the number of different words', () => {
    fc.assert(
      fc.property(scenarioArb, ({ now, words, cards }) => {
        const s = summarisePack(words, cards, now);
        const sum = s.counts.mastered + s.counts.learning + s.counts.tricky + s.counts.new;
        for (const n of Object.values(s.counts)) {
          expect(Number.isInteger(n) && n >= 0).toBe(true);
        }
        expect(s.total).toBe(new Set(words).size);
        expect(sum).toBe(s.total);
      }),
    );
  });

  it('PV-P2: each word is counted under the label of its last card; foreign cards change nothing', () => {
    fc.assert(
      fc.property(scenarioArb, ({ now, words, cards }) => {
        const last = lastCards(cards);
        const expected: Record<Mastery, number> = { mastered: 0, learning: 0, tricky: 0, new: 0 };
        for (const w of new Set(words)) expected[classifyCard(last.get(w), now)] += 1;
        const s = summarisePack(words, cards, now);
        expect(s.counts).toEqual(expected);

        const noCards = summarisePack(words, [], now);
        expect(noCards.counts.new).toBe(noCards.total);
        const foreignOnly = cards.filter((c) => !words.includes(c.word));
        expect(summarisePack(words, foreignOnly, now).counts.new).toBe(s.total);
      }),
    );
  });

  it('PV-P3: the tricky list holds the tricky words in the right order, at most 10', () => {
    fc.assert(
      fc.property(scenarioArb, ({ now, words, cards }) => {
        const last = lastCards(cards);
        const pool = [...new Set(words)];
        const trickyAll = pool
          .map((w, index) => ({ w, index, c: last.get(w) }))
          .filter((e) => classifyCard(e.c, now) === 'tricky')
          .sort((x, y) => (y.c?.lastMissedAt ?? 0) - (x.c?.lastMissedAt ?? 0) || x.index - y.index);

        const s = summarisePack(words, cards, now);
        expect(s.tricky).toEqual(trickyAll.slice(0, 10).map((e) => e.w));
        expect(s.tricky.length).toBe(Math.min(10, s.counts.tricky));
        expect(s.trickyMore).toBe(s.counts.tricky - s.tricky.length);
        expect(s.trickyMore).toBeGreaterThanOrEqual(0);
        expect(new Set(s.tricky).size).toBe(s.tricky.length);
      }),
    );
  });

  it('PV-P4: practised this week counts words with a finite lastSeenAt in the last 7 days', () => {
    fc.assert(
      fc.property(scenarioArb, ({ now, words, cards }) => {
        const last = lastCards(cards);
        let expected = 0;
        for (const w of new Set(words)) {
          const seen = last.get(w)?.lastSeenAt;
          if (seen !== undefined && Number.isFinite(seen) && seen <= now && now - seen < WEEK) expected += 1;
        }
        const s = summarisePack(words, cards, now);
        expect(s.practisedThisWeek).toBe(expected);
        expect(s.practisedThisWeek).toBeLessThanOrEqual(s.total);
      }),
    );
  });

  it('PV-P9: any order of the cards gives the same summary; inputs are not changed; never throws', () => {
    fc.assert(
      fc.property(scenarioArb, fc.integer(), ({ now, words, cards }, seed) => {
        // One card per word, so the order of the array cannot matter.
        const one = [...lastCards(cards).values()];
        const shuffled = [...one].sort((a, b) => ((a.word.charCodeAt(0) * 31 + seed) % 7) - ((b.word.charCodeAt(0) * 31 + seed) % 7));
        const reversed = [...one].reverse();
        const base = summarisePack(words, one, now);
        expect(summarisePack(words, shuffled, now)).toEqual(base);
        expect(summarisePack(words, reversed, now)).toEqual(base);

        const wordsCopy = structuredClone(words);
        const cardsCopy = structuredClone(cards);
        summarisePack(words, cards, now);
        expect(words).toEqual(wordsCopy);
        expect(cards).toEqual(cardsCopy);
      }),
    );
  });

  it('PV-P9: does not throw for empty inputs and odd numbers', () => {
    const odd = [NaN, Infinity, -Infinity, -1, 0, Number.MAX_VALUE];
    for (const n of odd) {
      expect(() => summarisePack([], [], n)).not.toThrow();
      expect(() => summarisePack(['a'], [], n)).not.toThrow();
      expect(() =>
        summarisePack(['a'], [card('a', { lastMissedAt: n, lastSeenAt: n, easeFactor: n })], n),
      ).not.toThrow();
    }
  });
});
