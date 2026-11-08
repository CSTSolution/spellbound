/**
 * Tests for shared/logic/practice.ts
 *
 * Properties P1–P7 from .kiro/specs/practice-engine/design.md section 8.
 * No Math.random: every random source here is a seeded generator or a constant.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  NEW_WORD_WINDOW,
  afterCorrect,
  afterMiss,
  afterPick,
  applyOutcome,
  chooseNextWord,
  emptySession,
  newCard,
  returnGap,
  type PracticeOutcome,
  type SrsSession,
} from './practice.js';
import { DAY_MS, MAX_EASE, MIN_EASE } from './srs.js';
import type { SrsCard } from '../types/index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const NOW = 1_700_000_000_000;
const PACK = 'level-1';

/** Small seeded generator (mulberry32). Returns numbers in [0, 1). */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function card(word: string, over: Partial<SrsCard> = {}): SrsCard {
  return { ...newCard(PACK, word), intervalDays: 1, dueAt: NOW + DAY_MS, ...over };
}

function cardMap(...cards: SrsCard[]): Map<string, SrsCard> {
  return new Map(cards.map((c) => [c.word, c]));
}

function session(pickCount: number, ...returns: Array<[string, number]>): SrsSession {
  return { pickCount, returns: returns.map(([word, atPick]) => ({ word, atPick })) };
}

const constant = (n: number) => () => n;

/**
 * A simulated child. Picks, answers, and updates card and session exactly as
 * the engine does (applyOutcome, afterPick, afterMiss, afterCorrect).
 */
type SimOptions = {
  words: readonly string[];
  picks: number;
  answer: (word: string, index: number) => PracticeOutcome;
  step: (index: number) => number;
  random: () => number;
  startNow?: number;
};
type SimResult = { picked: string[]; cards: Map<string, SrsCard>; now: number };

function simulate(opts: SimOptions): SimResult {
  const cards = new Map<string, SrsCard>();
  let s = emptySession();
  let now = opts.startNow ?? NOW;
  let last: string | null = null;
  const picked: string[] = [];
  const size = new Set(opts.words).size;
  for (let i = 0; i < opts.picks; i++) {
    const w = chooseNextWord(opts.words, cards, s, now, last, opts.random);
    if (w === null) break;
    s = afterPick(s);
    picked.push(w);
    const outcome = opts.answer(w, i);
    cards.set(w, applyOutcome(cards.get(w), PACK, w, outcome, now));
    s = outcome === 'missed' ? afterMiss(s, w, size, opts.random) : afterCorrect(s, w);
    last = w;
    now += opts.step(i);
  }
  return { picked, cards, now };
}

const ALL = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

// ---------------------------------------------------------------------------
// newCard / applyOutcome
// ---------------------------------------------------------------------------

describe('practice — newCard and applyOutcome', () => {
  it('newCard has the default values and no lastMissedAt', () => {
    const c = newCard('p', 'cat');
    expect(c).toEqual({
      packId: 'p',
      word: 'cat',
      intervalDays: 0,
      easeFactor: 2.5,
      dueAt: 0,
      streak: 0,
    });
    expect('lastMissedAt' in c).toBe(false);
  });

  it('correct answer with no card gives interval 1, streak 1, due in 1 day', () => {
    const c = applyOutcome(undefined, 'p', 'cat', 'correct', NOW);
    expect(c.packId).toBe('p');
    expect(c.word).toBe('cat');
    expect(c.intervalDays).toBe(1);
    expect(c.streak).toBe(1);
    expect(c.dueAt).toBe(NOW + DAY_MS);
    expect(c.lastMissedAt).toBeUndefined();
  });

  it('missed answer with no card gives interval 1, streak 0 and lastMissedAt = now', () => {
    const c = applyOutcome(undefined, 'p', 'cat', 'missed', NOW);
    expect(c.intervalDays).toBe(1);
    expect(c.streak).toBe(0);
    expect(c.dueAt).toBe(NOW + DAY_MS);
    expect(c.lastMissedAt).toBe(NOW);
  });

  it('correct answer on an existing card follows scheduleCorrect and keeps lastMissedAt', () => {
    const before = card('cat', { intervalDays: 3, easeFactor: 2.0, streak: 2, lastMissedAt: 99 });
    const c = applyOutcome(before, PACK, 'cat', 'correct', NOW);
    expect(c.intervalDays).toBe(6);
    expect(c.streak).toBe(3);
    expect(c.lastMissedAt).toBe(99);
  });

  it('missed answer on an existing card resets it and sets lastMissedAt', () => {
    const before = card('cat', { intervalDays: 30, easeFactor: 2.4, streak: 5, lastMissedAt: 99 });
    const c = applyOutcome(before, PACK, 'cat', 'missed', NOW);
    expect(c.intervalDays).toBe(1);
    expect(c.streak).toBe(0);
    expect(c.easeFactor).toBeCloseTo(2.2);
    expect(c.lastMissedAt).toBe(NOW);
  });

  it('does not change the card it was given', () => {
    const before = card('cat');
    const copy = { ...before };
    applyOutcome(before, PACK, 'cat', 'missed', NOW);
    applyOutcome(before, PACK, 'cat', 'correct', NOW);
    expect(before).toEqual(copy);
  });
});

// ---------------------------------------------------------------------------
// session helpers
// ---------------------------------------------------------------------------

describe('practice — returnGap and session', () => {
  it('returnGap for the given pack sizes (random 0)', () => {
    const r = constant(0);
    expect([1, 2, 3, 5, 6, 20].map((n) => returnGap(n, r))).toEqual([0, 1, 2, 2, 2, 2]);
  });

  it('returnGap for the given pack sizes (random 0.5)', () => {
    const r = constant(0.5);
    expect([1, 2, 3, 5, 6, 20].map((n) => returnGap(n, r))).toEqual([0, 1, 2, 3, 3, 3]);
  });

  it('returnGap for the given pack sizes (random just under 1)', () => {
    const r = constant(0.999999);
    expect([1, 2, 3, 5, 6, 20].map((n) => returnGap(n, r))).toEqual([0, 1, 2, 4, 4, 4]);
  });

  it('afterPick adds one to pickCount and keeps the returns', () => {
    const s = session(4, ['a', 6]);
    expect(afterPick(s)).toEqual(session(5, ['a', 6]));
  });

  it('afterMiss schedules the return at pickCount + gap', () => {
    const s = afterMiss(session(5), 'a', 10, constant(0.5));
    expect(s).toEqual(session(5, ['a', 8]));
  });

  it('afterMiss replaces an older return for the same word and keeps the others', () => {
    const s = afterMiss(session(5, ['a', 6], ['b', 7]), 'a', 10, constant(0));
    expect(s.returns).toHaveLength(2);
    expect(s.returns.find((r) => r.word === 'a')?.atPick).toBe(7);
    expect(s.returns.find((r) => r.word === 'b')?.atPick).toBe(7);
  });

  it('afterCorrect removes only the entry for that word', () => {
    const s = afterCorrect(session(5, ['a', 6], ['b', 7]), 'a');
    expect(s).toEqual(session(5, ['b', 7]));
  });

  it('P2: repeated correct answers never shorten the interval and grow the streak by 1', () => {
    const startArb = fc.record({
      intervalDays: fc.integer({ min: 0, max: 365 }),
      easeFactor: fc.double({ min: MIN_EASE, max: MAX_EASE, noNaN: true, noDefaultInfinity: true }),
      streak: fc.integer({ min: 0, max: 50 }),
    });
    fc.assert(
      fc.property(
        startArb,
        fc.array(fc.integer({ min: 1, max: 5 * DAY_MS }), { minLength: 1, maxLength: 30 }),
        (start, gaps) => {
          let c: SrsCard = { ...newCard(PACK, 'cat'), ...start };
          let now = NOW;
          for (const gap of gaps) {
            now += gap;
            const next = applyOutcome(c, PACK, 'cat', 'correct', now);
            expect(next.intervalDays).toBeGreaterThanOrEqual(c.intervalDays);
            expect(next.streak).toBe(c.streak + 1);
            expect(next.dueAt).toBe(now + next.intervalDays * DAY_MS);
            c = next;
          }
        },
      ),
    );
  });

  it('P5: card values stay in bounds over any sequence of outcomes', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.boolean(), fc.integer({ min: 0, max: 3 * DAY_MS })), {
          minLength: 1,
          maxLength: 100,
        }),
        (steps) => {
          let c: SrsCard | undefined;
          let now = NOW;
          for (const [correct, gap] of steps) {
            now += gap;
            const before = c;
            const next = applyOutcome(c, PACK, 'cat', correct ? 'correct' : 'missed', now);
            expect(next.easeFactor).toBeGreaterThanOrEqual(MIN_EASE);
            expect(next.easeFactor).toBeLessThanOrEqual(MAX_EASE);
            expect(Number.isInteger(next.intervalDays)).toBe(true);
            expect(next.intervalDays).toBeGreaterThanOrEqual(0);
            expect(Number.isInteger(next.streak)).toBe(true);
            expect(next.streak).toBeGreaterThanOrEqual(0);
            if (correct) {
              expect(next.lastMissedAt).toBe(before?.lastMissedAt);
            } else {
              expect(next.intervalDays).toBe(1);
              expect(next.streak).toBe(0);
              expect(next.lastMissedAt).toBe(now);
            }
            c = next;
          }
        },
      ),
    );
  });

  it('P6: session gap and bookkeeping', () => {
    const randomArb = fc.double({ min: 0, max: 1, noNaN: true, maxExcluded: true });
    const returnsArb = fc.uniqueArray(
      fc.record({ word: fc.constantFrom(...ALL), atPick: fc.integer({ min: 0, max: 2000 }) }),
      { selector: (r) => r.word, maxLength: ALL.length },
    );
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1000 }),
        returnsArb,
        fc.constantFrom(...ALL),
        fc.integer({ min: 2, max: 30 }),
        randomArb,
        (pickCount, returns, word, packSize, r) => {
          const s: SrsSession = { pickCount, returns };

          const missed = afterMiss(s, word, packSize, constant(r));
          const entry = missed.returns.find((x) => x.word === word);
          const gap = (entry?.atPick ?? NaN) - pickCount;
          const g = 2 + Math.floor(r * 3);
          if (packSize >= 6) {
            expect(gap).toBeGreaterThanOrEqual(2);
            expect(gap).toBeLessThanOrEqual(4);
          }
          expect(gap).toBe(Math.min(g, Math.max(1, packSize - 1)));
          expect(missed.returns.filter((x) => x.word === word)).toHaveLength(1);
          expect(new Set(missed.returns.map((x) => x.word)).size).toBe(missed.returns.length);
          expect(missed.pickCount).toBe(pickCount);
          for (const old of returns) {
            if (old.word !== word) expect(missed.returns).toContainEqual(old);
          }

          const cleared = afterCorrect(s, word);
          expect(cleared.returns.some((x) => x.word === word)).toBe(false);
          expect(cleared.returns).toEqual(returns.filter((x) => x.word !== word));
          expect(cleared.pickCount).toBe(pickCount);

          const picked = afterPick(s);
          expect(picked.pickCount).toBe(pickCount + 1);
          expect(picked.returns).toEqual(returns);
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// chooseNextWord — one rule at a time
// ---------------------------------------------------------------------------

describe('practice — chooseNextWord rules', () => {
  const words = ['a', 'b', 'c', 'd'];

  it('empty pack gives null', () => {
    expect(chooseNextWord([], new Map(), emptySession(), NOW, null, constant(0))).toBeNull();
  });

  it('one-word pack gives that word, even when it was the last', () => {
    expect(chooseNextWord(['a'], new Map(), emptySession(), NOW, 'a', constant(0))).toBe('a');
  });

  it('two-word pack never repeats the last word', () => {
    const r = constant(0);
    expect(chooseNextWord(['a', 'b'], new Map(), emptySession(), NOW, 'a', r)).toBe('b');
    expect(chooseNextWord(['a', 'b'], new Map(), emptySession(), NOW, 'b', r)).toBe('a');
  });

  it('a last word that is not in the pack changes nothing', () => {
    expect(chooseNextWord(words, new Map(), emptySession(), NOW, 'zzz', constant(0))).toBe('a');
  });

  it('duplicates in words are ignored', () => {
    expect(chooseNextWord(['a', 'a', 'b'], new Map(), emptySession(), NOW, 'a', constant(0))).toBe('b');
    expect(chooseNextWord(['a', 'a'], new Map(), emptySession(), NOW, null, constant(0))).toBe('a');
  });

  it('(a) a due return beats a card due by the clock and a new word', () => {
    const cards = cardMap(card('b', { dueAt: NOW - 1000 }), card('c'));
    const w = chooseNextWord(words, cards, session(5, ['c', 5]), NOW, null, constant(0));
    expect(w).toBe('c');
  });

  it('(a) a return that is not yet due is skipped', () => {
    const cards = cardMap(card('b', { dueAt: NOW - 1000 }), card('c'));
    const w = chooseNextWord(words, cards, session(4, ['c', 5]), NOW, null, constant(0));
    expect(w).toBe('b');
  });

  it('(a) the return due earliest wins; equal pick numbers go by pack order', () => {
    const cards = cardMap(card('a'), card('b'), card('c'), card('d'));
    expect(chooseNextWord(words, cards, session(9, ['d', 6], ['b', 8]), NOW, null, constant(0))).toBe('d');
    expect(chooseNextWord(words, cards, session(9, ['d', 7], ['b', 7]), NOW, null, constant(0))).toBe('b');
  });

  it('(a) a due return for the last word is skipped', () => {
    const cards = cardMap(card('a'), card('b'), card('c'), card('d'));
    expect(chooseNextWord(words, cards, session(9, ['a', 3]), NOW, 'a', constant(0))).toBe('b');
  });

  it('(b) the most overdue card wins over a new word', () => {
    const cards = cardMap(
      card('a', { dueAt: NOW - 500 }),
      card('b', { dueAt: NOW - 5000 }),
      card('c', { dueAt: NOW + 5000 }),
    );
    expect(chooseNextWord(words, cards, emptySession(), NOW, null, constant(0))).toBe('b');
  });

  it('(b) a card due exactly now counts as due', () => {
    const cards = cardMap(card('c', { dueAt: NOW }));
    expect(chooseNextWord(words, cards, emptySession(), NOW, null, constant(0))).toBe('c');
  });

  it('(b) equal dueAt goes by pack order', () => {
    const cards = cardMap(card('c', { dueAt: NOW - 10 }), card('b', { dueAt: NOW - 10 }));
    expect(chooseNextWord(words, cards, emptySession(), NOW, null, constant(0))).toBe('b');
  });

  it('(c) a new word is chosen in pack order inside a window of 3', () => {
    const many = ['a', 'b', 'c', 'd', 'e'];
    expect(chooseNextWord(many, new Map(), emptySession(), NOW, null, constant(0))).toBe('a');
    expect(chooseNextWord(many, new Map(), emptySession(), NOW, null, constant(0.5))).toBe('b');
    expect(chooseNextWord(many, new Map(), emptySession(), NOW, null, constant(0.999999))).toBe('c');
    expect(NEW_WORD_WINDOW).toBe(3);
  });

  it('(c) the window skips words that already have a card', () => {
    const cards = cardMap(card('a'), card('b'));
    expect(chooseNextWord(['a', 'b', 'c', 'd', 'e', 'f'], cards, emptySession(), NOW, null, constant(0.999999))).toBe('e');
  });

  it('(c) fewer than 3 new words: window is the number of new words', () => {
    const cards = cardMap(card('a'), card('b'));
    expect(chooseNextWord(words, cards, emptySession(), NOW, null, constant(0.999999))).toBe('d');
  });

  it('(d) with nothing due and nothing new, the soonest card wins', () => {
    const cards = cardMap(
      card('a', { dueAt: NOW + 3 * DAY_MS }),
      card('b', { dueAt: NOW + DAY_MS }),
      card('c', { dueAt: NOW + 2 * DAY_MS }),
      card('d', { dueAt: NOW + 4 * DAY_MS }),
    );
    expect(chooseNextWord(words, cards, emptySession(), NOW, null, constant(0))).toBe('b');
  });

  it('(d) equal dueAt goes by pack order; the last word is skipped', () => {
    const cards = cardMap(card('a'), card('b'), card('c'), card('d'));
    expect(chooseNextWord(words, cards, emptySession(), NOW, null, constant(0))).toBe('a');
    expect(chooseNextWord(words, cards, emptySession(), NOW, 'a', constant(0))).toBe('b');
  });

  it('cards and returns for words that are not in the pack are ignored', () => {
    const cards = cardMap(card('zzz', { dueAt: 0 }));
    const w = chooseNextWord(['a', 'b'], cards, session(9, ['zzz', 1]), NOW, null, constant(0));
    expect(w).toBe('a');
  });
});

// ---------------------------------------------------------------------------
// chooseNextWord — properties
// ---------------------------------------------------------------------------

const orderArb = fc.shuffledSubarray(ALL, { minLength: 1, maxLength: ALL.length });
const dueArb = fc.array(fc.option(fc.integer({ min: 0, max: 2000 }), { nil: undefined }), {
  minLength: ALL.length,
  maxLength: ALL.length,
});
const returnsArb = fc.uniqueArray(
  fc.record({ word: fc.constantFrom(...ALL, 'zzz'), atPick: fc.integer({ min: 0, max: 20 }) }),
  { selector: (r) => r.word, maxLength: 6 },
);

function buildCards(dues: ReadonlyArray<number | undefined>): Map<string, SrsCard> {
  const m = new Map<string, SrsCard>();
  ALL.forEach((w, i) => {
    const due = dues[i];
    if (due !== undefined) m.set(w, card(w, { dueAt: due }));
  });
  m.set('zzz', card('zzz', { dueAt: 0 })); // a card for a word that is not in the pack
  return m;
}

describe('practice — chooseNextWord properties', () => {
  it('P3: result is a pack word, never the last (2+ words), and deterministic', () => {
    fc.assert(
      fc.property(
        orderArb,
        dueArb,
        returnsArb,
        fc.integer({ min: 0, max: 25 }),
        fc.integer({ min: 0, max: 2500 }),
        fc.option(fc.constantFrom(...ALL, 'zzz'), { nil: null }),
        fc.integer({ min: 0, max: 0xffffffff }),
        (words, dues, returns, pickCount, now, last, seed) => {
          const cards = buildCards(dues);
          const s: SrsSession = { pickCount, returns };
          const a = chooseNextWord(words, cards, s, now, last, seeded(seed));
          const b = chooseNextWord(words, cards, s, now, last, seeded(seed));
          expect(a).toBe(b);
          expect(a).not.toBeNull();
          expect(words).toContain(a);
          if (words.length >= 2) expect(a).not.toBe(last);
          if (words.length === 1) expect(a).toBe(words[0]);
        },
      ),
    );
  });

  it('P3: empty pack gives null for any cards and session', () => {
    fc.assert(
      fc.property(dueArb, returnsArb, fc.integer({ min: 0, max: 25 }), (dues, returns, pickCount) => {
        expect(chooseNextWord([], buildCards(dues), { pickCount, returns }, 100, null, constant(0))).toBeNull();
      }),
    );
  });

  it('P7: agrees with a plain reference model of the four rules', () => {
    fc.assert(
      fc.property(
        fc.shuffledSubarray(ALL, { minLength: 2, maxLength: ALL.length }),
        dueArb,
        returnsArb,
        fc.integer({ min: 0, max: 25 }),
        fc.integer({ min: 0, max: 2500 }),
        fc.option(fc.constantFrom(...ALL), { nil: null }),
        fc.constantFrom(0, 0.34, 0.5, 0.67, 0.999999),
        (words, dues, returns, pickCount, now, last, r) => {
          const cards = buildCards(dues);
          const s: SrsSession = { pickCount, returns };
          const got = chooseNextWord(words, cards, s, now, last, constant(r));

          // Reference model: four plain filters over the candidates.
          const cands = words.filter((w) => w !== last);
          const pos = (w: string) => words.indexOf(w);
          const dueReturns = returns
            .filter((x) => cands.includes(x.word) && x.atPick <= pickCount)
            .sort((x, y) => x.atPick - y.atPick || pos(x.word) - pos(y.word));
          const dueCards = cands
            .filter((w) => (cards.get(w)?.dueAt ?? Infinity) <= now)
            .sort((x, y) => (cards.get(x)?.dueAt ?? 0) - (cards.get(y)?.dueAt ?? 0) || pos(x) - pos(y));
          const unseen = cands.filter((w) => !cards.has(w));
          const rest = cands
            .slice()
            .sort((x, y) => (cards.get(x)?.dueAt ?? 0) - (cards.get(y)?.dueAt ?? 0) || pos(x) - pos(y));

          let expected: string | undefined;
          if (dueReturns.length > 0) expected = dueReturns[0]?.word;
          else if (dueCards.length > 0) expected = dueCards[0];
          else if (unseen.length > 0) {
            const n = Math.min(3, unseen.length);
            expected = unseen[Math.floor(r * n)];
            // The window is at most 3 wide and in pack order.
            expect(unseen.slice(0, n)).toContain(got);
          } else expected = rest[0];

          expect(got).toBe(expected);
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// Simulated child: P1 and P4
// ---------------------------------------------------------------------------

describe('practice — simulated child', () => {
  function makeWords(n: number): string[] {
    return Array.from({ length: n }, (_, i) => `w${i}`);
  }

  it('P1: a missed word comes back within 5 picks (pack of 6 to 20)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 6, max: 20 }),
        fc.integer({ min: 0, max: 25 }),
        fc.integer({ min: 0, max: 0xffffffff }),
        (size, warmup, seed) => {
          const words = makeWords(size);
          const random = seeded(seed);
          const cards = new Map<string, SrsCard>();
          let s = emptySession();
          let now = NOW;
          let last: string | null = null;
          let missedWord: string | null = null;
          let picksSinceMiss = 0;
          let returned = false;

          for (let i = 0; i < warmup + 1 + 5; i++) {
            const w = chooseNextWord(words, cards, s, now, last, random);
            expect(w).not.toBeNull();
            if (w === null) return;
            s = afterPick(s);
            const isMiss = i === warmup;
            if (missedWord !== null) {
              picksSinceMiss++;
              if (w === missedWord) {
                returned = true;
                break;
              }
            }
            const outcome: PracticeOutcome = isMiss ? 'missed' : 'correct';
            cards.set(w, applyOutcome(cards.get(w), PACK, w, outcome, now));
            if (isMiss) {
              missedWord = w;
              expect((cards.get(w)?.dueAt ?? 0) - now).toBe(DAY_MS);
              s = afterMiss(s, w, size, random);
            } else {
              s = afterCorrect(s, w);
            }
            last = w;
            now += Math.floor(random() * 1000);
          }
          expect(returned).toBe(true);
          expect(picksSinceMiss).toBeLessThanOrEqual(5);
        },
      ),
    );
  });

  it('P4: every word of the pack is chosen over enough picks', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 12 }),
        fc.integer({ min: 0, max: 0xffffffff }),
        (size, seed) => {
          const words = makeWords(size);
          const answers = seeded(seed ^ 0x1234);
          const steps = seeded(seed ^ 0x5678);
          const { picked } = simulate({
            words,
            picks: 30 * size,
            answer: () => (answers() < 0.5 ? 'correct' : 'missed'),
            step: () => Math.floor(steps() * 3 * DAY_MS),
            random: seeded(seed),
          });
          for (const w of words) expect(picked).toContain(w);
        },
      ),
    );
  });

  it('P4: a word that is always missed does not starve the others', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 12 }),
        fc.integer({ min: 0, max: 0xffffffff }),
        (size, seed) => {
          const words = makeWords(size);
          const answers = seeded(seed ^ 0x1234);
          const steps = seeded(seed ^ 0x5678);
          const { picked } = simulate({
            words,
            picks: 30 * size,
            answer: (w) => (w === 'w0' ? 'missed' : answers() < 0.5 ? 'correct' : 'missed'),
            step: () => Math.floor(steps() * 3 * DAY_MS),
            random: seeded(seed),
          });
          for (const w of words) expect(picked).toContain(w);
        },
      ),
    );
  });

  it('a pack of 2 where one word is always missed still offers both words', () => {
    const { picked } = simulate({
      words: ['x', 'y'],
      picks: 40,
      answer: (w) => (w === 'x' ? 'missed' : 'correct'),
      step: () => 1000,
      random: seeded(7),
    });
    expect(picked.filter((w) => w === 'x').length).toBeGreaterThan(5);
    expect(picked.filter((w) => w === 'y').length).toBeGreaterThan(5);
    for (let i = 1; i < picked.length; i++) expect(picked[i]).not.toBe(picked[i - 1]);
  });

  it('a pack of 6 where the first word is missed brings it back within 5 picks', () => {
    const words = makeWords(6);
    const { picked } = simulate({
      words,
      picks: 6,
      answer: (_w, i) => (i === 0 ? 'missed' : 'correct'),
      step: () => 1000,
      random: constant(0.999999),
    });
    const first = picked[0];
    expect(picked.slice(1, 6)).toContain(first);
  });
});
