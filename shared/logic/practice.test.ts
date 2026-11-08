/**
 * Tests for shared/logic/practice.ts
 *
 * Properties P1–P7 from .kiro/specs/practice-engine/design.md section 8
 * (P4 is the strict fairness window, P15 the fairness rule itself).
 * No Math.random: every random source here is a seeded generator or a constant.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  FAIRNESS_BASE,
  FAIRNESS_PER_WORD,
  NEW_WORD_WINDOW,
  afterCorrect,
  afterMiss,
  afterPick,
  applyOutcome,
  chooseNextWord,
  emptySession,
  fairnessWindow,
  newCard,
  overdueWord,
  returnGap,
  type PracticeOutcome,
  type SessionPick,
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
  return {
    pickCount,
    returns: returns.map(([word, atPick]) => ({ word, atPick })),
    lastPicks: [],
  };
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
    s = afterPick(s, w);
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

describe('practice — lastSeenAt (PV-4, PV-P7)', () => {
  it('newCard has no lastSeenAt', () => {
    expect('lastSeenAt' in newCard('p', 'cat')).toBe(false);
  });

  it('correct and missed answers with no card set lastSeenAt = now', () => {
    expect(applyOutcome(undefined, 'p', 'cat', 'correct', NOW).lastSeenAt).toBe(NOW);
    expect(applyOutcome(undefined, 'p', 'cat', 'missed', NOW).lastSeenAt).toBe(NOW);
  });

  it('an older card without lastSeenAt gets one on the next answer', () => {
    const before = card('cat');
    expect(before.lastSeenAt).toBeUndefined();
    expect(applyOutcome(before, PACK, 'cat', 'correct', NOW).lastSeenAt).toBe(NOW);
    expect(applyOutcome(before, PACK, 'cat', 'missed', NOW).lastSeenAt).toBe(NOW);
  });

  it('a correct answer keeps lastMissedAt; a missed answer sets it to now', () => {
    const before = card('cat', { lastMissedAt: 99, lastSeenAt: 100 });
    const ok = applyOutcome(before, PACK, 'cat', 'correct', NOW);
    expect(ok.lastMissedAt).toBe(99);
    expect(ok.lastSeenAt).toBe(NOW);
    expect(applyOutcome(before, PACK, 'cat', 'missed', NOW).lastMissedAt).toBe(NOW);
  });

  it('PV-P7: lastSeenAt is now for any card and outcome; ids stay as given', () => {
    const cardArb = fc.record(
      {
        intervalDays: fc.integer({ min: 0, max: 400 }),
        easeFactor: fc.integer({ min: 130, max: 250 }).map((e) => e / 100),
        dueAt: fc.integer({ min: 0, max: 2_000_000_000_000 }),
        streak: fc.integer({ min: 0, max: 50 }),
        lastMissedAt: fc.integer({ min: 0, max: 2_000_000_000_000 }),
        lastSeenAt: fc.integer({ min: 0, max: 2_000_000_000_000 }),
      },
      { requiredKeys: ['intervalDays', 'easeFactor', 'dueAt', 'streak'] },
    );
    fc.assert(
      fc.property(
        fc.option(cardArb, { nil: undefined }),
        fc.constantFrom<PracticeOutcome>('correct', 'missed'),
        fc.integer({ min: 0, max: 2_000_000_000_000 }),
        (rest, outcome, now) => {
          const before = rest === undefined ? undefined : { packId: 'p', word: 'w', ...rest };
          const after = applyOutcome(before, 'p', 'w', outcome, now);
          expect(after.lastSeenAt).toBe(now);
          expect(after.packId).toBe('p');
          expect(after.word).toBe('w');
          if (outcome === 'missed') expect(after.lastMissedAt).toBe(now);
          else expect(after.lastMissedAt).toBe(before?.lastMissedAt);
        },
      ),
    );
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

  it('afterPick adds one to pickCount, records the pick and keeps the returns', () => {
    const s = session(4, ['a', 6]);
    expect(afterPick(s, 'x')).toEqual({
      pickCount: 5,
      returns: [{ word: 'a', atPick: 6 }],
      lastPicks: [{ word: 'x', at: 4 }],
    });
  });

  it('afterPick keeps one entry per word: the latest pick replaces the old one', () => {
    const s1 = afterPick(afterPick(afterPick(emptySession(), 'x'), 'y'), 'x');
    expect(s1.pickCount).toBe(3);
    expect(s1.lastPicks).toHaveLength(2);
    expect(s1.lastPicks).toContainEqual({ word: 'x', at: 2 });
    expect(s1.lastPicks).toContainEqual({ word: 'y', at: 1 });
  });

  it('afterMiss and afterCorrect keep the last picks', () => {
    const s = afterPick(emptySession(), 'a');
    expect(afterMiss(s, 'a', 10, constant(0)).lastPicks).toEqual(s.lastPicks);
    expect(afterCorrect(s, 'a').lastPicks).toEqual(s.lastPicks);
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
    const picksArb = fc.uniqueArray(
      fc.record({ word: fc.constantFrom(...ALL), at: fc.integer({ min: 0, max: 1000 }) }),
      { selector: (r) => r.word, maxLength: ALL.length },
    );
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1000 }),
        returnsArb,
        picksArb,
        fc.constantFrom(...ALL),
        fc.integer({ min: 2, max: 30 }),
        randomArb,
        (pickCount, returns, lastPicks, word, packSize, r) => {
          const s: SrsSession = { pickCount, returns, lastPicks };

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
          expect(missed.lastPicks).toEqual(lastPicks);
          for (const old of returns) {
            if (old.word !== word) expect(missed.returns).toContainEqual(old);
          }

          const cleared = afterCorrect(s, word);
          expect(cleared.returns.some((x) => x.word === word)).toBe(false);
          expect(cleared.returns).toEqual(returns.filter((x) => x.word !== word));
          expect(cleared.pickCount).toBe(pickCount);
          expect(cleared.lastPicks).toEqual(lastPicks);

          const picked = afterPick(s, word);
          expect(picked.pickCount).toBe(pickCount + 1);
          expect(picked.returns).toEqual(returns);
          expect(picked.lastPicks.filter((x) => x.word === word)).toEqual([{ word, at: pickCount }]);
          expect(new Set(picked.lastPicks.map((x) => x.word)).size).toBe(picked.lastPicks.length);
          for (const old of lastPicks) {
            if (old.word !== word) expect(picked.lastPicks).toContainEqual(old);
          }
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
    const w = chooseNextWord(['a', 'b'], cards, session(5, ['zzz', 1]), NOW, null, constant(0));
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
          const s: SrsSession = { pickCount, returns, lastPicks: [] };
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
        expect(
          chooseNextWord([], buildCards(dues), { pickCount, returns, lastPicks: [] }, 100, null, constant(0)),
        ).toBeNull();
      }),
    );
  });

  it('P7: agrees with a plain reference model of the rules (a) to (d)', () => {
    // Early in a session (pickCount 0 to 7) no word can be overdue for a pack of
    // 2 to 8 words (K >= 10), so the fairness rule is not in play here; see P15.
    fc.assert(
      fc.property(
        fc.shuffledSubarray(ALL, { minLength: 2, maxLength: ALL.length }),
        dueArb,
        returnsArb,
        fc.integer({ min: 0, max: 7 }),
        fc.integer({ min: 0, max: 2500 }),
        fc.option(fc.constantFrom(...ALL), { nil: null }),
        fc.constantFrom(0, 0.34, 0.5, 0.67, 0.999999),
        (words, dues, returns, pickCount, now, last, r) => {
          const cards = buildCards(dues);
          const s: SrsSession = { pickCount, returns, lastPicks: [] };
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

  it('P1: a missed word comes back within 5 picks, plus the fairness picks that come first', () => {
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
          let fairnessPicksSinceMiss = 0;
          let returned = false;

          for (let i = 0; i < warmup + 1 + size + 4; i++) {
            const forced = overdueWord(words, s, last) !== null;
            const w = chooseNextWord(words, cards, s, now, last, random);
            expect(w).not.toBeNull();
            if (w === null) return;
            s = afterPick(s, w);
            const isMiss = i === warmup;
            if (missedWord !== null) {
              picksSinceMiss++;
              if (forced) fairnessPicksSinceMiss++;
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
          // Exact bound: 5 picks, plus one for each fairness pick that came first.
          expect(picksSinceMiss).toBeLessThanOrEqual(5 + fairnessPicksSinceMiss);
          // With no fairness pick in the way, the 5-pick promise holds as it stands.
          if (fairnessPicksSinceMiss === 0) expect(picksSinceMiss).toBeLessThanOrEqual(5);
          // Whatever the fairness picks, the return is never later than n + 4 picks.
          expect(picksSinceMiss).toBeLessThanOrEqual(size + 4);
        },
      ),
    );
  });

  it('fairness outranks a due return: the return waits for a run of overdue words, at most n - 1', () => {
    // Pack of 10 (K = 34). w0 is missed at pick 35, so its return (gap 2) is due at pick 38.
    // w1..w8 were last picked at 2..9, so they turn overdue at picks 36..43, one after another.
    const size = 10;
    const words = makeWords(size);
    const first = 2 + fairnessWindow(size); // 36: the pick at which w1 turns overdue
    let s: SrsSession = {
      pickCount: first,
      returns: [{ word: 'w0', atPick: first + 2 }],
      lastPicks: [
        ...Array.from({ length: size - 2 }, (_, i): SessionPick => ({ word: `w${i + 1}`, at: 2 + i })),
        { word: 'w9', at: first - 2 },
        { word: 'w0', at: first - 1 },
      ],
    };
    const picks: string[] = [];
    let last: string | null = 'w0';
    for (let i = 0; i < size - 1; i++) {
      const w = chooseNextWord(words, new Map(), s, NOW, last, constant(0));
      if (w === null) throw new Error('unexpected null');
      picks.push(w);
      s = afterPick(s, w);
      last = w;
    }
    expect(picks).toEqual(['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8', 'w0']);
    // The return was due at the 3rd pick after the miss; it came at the 9th (= n - 1), within n + 4.
    expect(picks.indexOf('w0') + 1).toBe(size - 1);
    expect(picks.indexOf('w0') + 1).toBeLessThanOrEqual(size + 4);
  });

  it('P4: in any window of K = 3n + 4 picks every word is chosen (adversarial answers and clock)', () => {
    const jumpArb = fc.constantFrom(0, 1, 999, 60_000, DAY_MS, 3 * DAY_MS, 30 * DAY_MS);
    const answersArb = fc.oneof(
      fc.array(fc.boolean(), { minLength: 1, maxLength: 64 }), // arbitrary answer sequence, cycled
      fc.constant([false]), // always miss
      fc.constant([true]), // always correct
    );
    const jumpsArb = fc.oneof(
      fc.array(jumpArb, { minLength: 1, maxLength: 32 }), // arbitrary clock jumps, cycled
      fc.constant([3 * DAY_MS]), // 3-day jumps every pick
      fc.constant([0]), // the clock never moves
    );
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 12 }),
        answersArb,
        jumpsArb,
        fc.array(fc.integer({ min: 0, max: 11 }), { maxLength: 12 }), // words that are always missed
        fc.constantFrom('seeded', 'zero', 'max'),
        fc.integer({ min: 0, max: 0xffffffff }),
        (size, answers, jumps, alwaysMissed, randomKind, seed) => {
          const words = makeWords(size);
          const k = fairnessWindow(size);
          const random =
            randomKind === 'zero' ? constant(0) : randomKind === 'max' ? constant(0.999999) : seeded(seed);
          const total = 4 * k;
          const { picked } = simulate({
            words,
            picks: total,
            answer: (w, i) =>
              alwaysMissed.includes(Number(w.slice(1))) || answers[i % answers.length] === false
                ? 'missed'
                : 'correct',
            step: (i) => jumps[i % jumps.length] ?? 0,
            random,
          });
          expect(picked).toHaveLength(total);
          if (size >= 2) {
            for (let i = 1; i < picked.length; i++) expect(picked[i]).not.toBe(picked[i - 1]);
          }
          // The window bound, exactly: every window of K consecutive picks holds every word.
          for (let start = 0; start + k <= picked.length; start++) {
            const inWindow = new Set(picked.slice(start, start + k));
            for (const w of words) {
              if (!inWindow.has(w)) {
                throw new Error(`word ${w} missing from picks ${start}..${start + k - 1} (n=${size}, K=${k})`);
              }
            }
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it('P4: the window bound holds when only some words are ever answered correctly', () => {
    // Worst case for the old rules: one word is always right and is pushed far out,
    // the others are always wrong and keep coming back as in-session returns.
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 12 }),
        fc.integer({ min: 0, max: 11 }),
        fc.constantFrom(0, 0.5, 0.999999),
        (size, correctIndex, r) => {
          const words = makeWords(size);
          const k = fairnessWindow(size);
          const { picked } = simulate({
            words,
            picks: 5 * k,
            answer: (w) => (w === `w${correctIndex % size}` ? 'correct' : 'missed'),
            step: () => 3 * DAY_MS,
            random: constant(r),
          });
          for (let start = 0; start + k <= picked.length; start++) {
            const inWindow = new Set(picked.slice(start, start + k));
            expect(inWindow.size).toBe(size);
          }
        },
      ),
    );
  });

  it('seeded: every word of the pack is chosen over enough picks', () => {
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

  it('seeded: a word that is always missed does not starve the others', () => {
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

  it('seeded regression: the checkpoint counterexample [6, 0] (180 picks) chooses every word', () => {
    const words = makeWords(6);
    const answers = seeded(0 ^ 0x1234);
    const steps = seeded(0 ^ 0x5678);
    const { picked } = simulate({
      words,
      picks: 180,
      answer: () => (answers() < 0.5 ? 'correct' : 'missed'),
      step: () => Math.floor(steps() * 3 * DAY_MS),
      random: seeded(0),
    });
    for (const w of words) expect(picked).toContain(w);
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

// ---------------------------------------------------------------------------
// Fairness rule (0)
// ---------------------------------------------------------------------------

describe('practice — fairness rule', () => {
  const abc = ['a', 'b', 'c']; // n = 3, K = 13

  it('K is 3n + 4', () => {
    expect(FAIRNESS_PER_WORD).toBe(3);
    expect(FAIRNESS_BASE).toBe(4);
    expect([0, 1, 2, 3, 6, 10].map(fairnessWindow)).toEqual([4, 7, 10, 13, 22, 34]);
  });

  it('nobody is overdue in a fresh session', () => {
    expect(overdueWord(abc, emptySession(), null)).toBeNull();
    expect(overdueWord([], emptySession(), null)).toBeNull();
  });

  it('a word that was not chosen in the previous K - 1 picks is overdue (boundary)', () => {
    const picks = (a: number, b: number, c: number): SessionPick[] => [
      { word: 'a', at: a },
      { word: 'b', at: b },
      { word: 'c', at: c },
    ];
    // a was last picked at 0. At pickCount 12 its age is 12 = K - 1: not yet.
    expect(overdueWord(abc, { pickCount: 12, returns: [], lastPicks: picks(0, 10, 11) }, null)).toBeNull();
    // At pickCount 13 its age is 13 = K: it must be picked now.
    expect(overdueWord(abc, { pickCount: 13, returns: [], lastPicks: picks(0, 11, 12) }, null)).toBe('a');
  });

  it('a word never picked counts as picked just before the session, in pack order', () => {
    // virtual last picks: a at -3, b at -2, c at -1. Age of a at pickCount p is p + 3.
    expect(overdueWord(abc, { pickCount: 9, returns: [], lastPicks: [] }, null)).toBeNull();
    expect(overdueWord(abc, { pickCount: 10, returns: [], lastPicks: [] }, null)).toBe('a');
    expect(overdueWord(abc, { pickCount: 11, returns: [], lastPicks: [] }, null)).toBe('a');
    // Once a was picked, b is next in line.
    const s: SrsSession = { pickCount: 11, returns: [], lastPicks: [{ word: 'a', at: 10 }] };
    expect(overdueWord(abc, s, 'a')).toBe('b');
  });

  it('the oldest overdue word wins; equal ages go by pack order; last is never returned', () => {
    const s: SrsSession = {
      pickCount: 40,
      returns: [],
      lastPicks: [
        { word: 'a', at: 5 },
        { word: 'b', at: 2 },
        { word: 'c', at: 2 },
      ],
    };
    expect(overdueWord(abc, s, null)).toBe('b');
    expect(overdueWord(abc, s, 'b')).toBe('c');
    expect(overdueWord(abc, s, 'c')).toBe('b');
  });

  it('chooseNextWord serves an overdue word before a due return, a due card and a new word', () => {
    const cards = cardMap(card('b', { dueAt: NOW - 1000 }));
    const s: SrsSession = {
      pickCount: 13,
      returns: [{ word: 'c', atPick: 5 }],
      lastPicks: [
        { word: 'a', at: 0 },
        { word: 'b', at: 11 },
        { word: 'c', at: 12 },
      ],
    };
    expect(chooseNextWord(abc, cards, s, NOW, 'c', constant(0))).toBe('a');
    // One pick earlier nothing is overdue, so the due return wins as before.
    expect(chooseNextWord(abc, cards, { ...s, pickCount: 12 }, NOW, 'b', constant(0))).toBe('c');
  });

  it('fairness does not read the random source', () => {
    const s: SrsSession = { pickCount: 50, returns: [], lastPicks: [] };
    let reads = 0;
    const counting = () => {
      reads++;
      return 0.3;
    };
    expect(chooseNextWord(abc, new Map(), s, NOW, null, counting)).toBe('a');
    expect(reads).toBe(0);
  });

  it('P15: the overdue word is the oldest one with age >= K, and it beats every other rule', () => {
    const picksArb = fc.uniqueArray(
      fc.record({ word: fc.constantFrom(...ALL), at: fc.integer({ min: 0, max: 80 }) }),
      { selector: (r) => r.word, maxLength: ALL.length },
    );
    fc.assert(
      fc.property(
        fc.shuffledSubarray(ALL, { minLength: 2, maxLength: ALL.length }),
        picksArb,
        returnsArb,
        dueArb,
        fc.integer({ min: 0, max: 100 }),
        fc.option(fc.constantFrom(...ALL), { nil: null }),
        fc.integer({ min: 0, max: 0xffffffff }),
        (words, lastPicks, returns, dues, pickCount, last, seed) => {
          const s: SrsSession = { pickCount, returns, lastPicks };
          const k = fairnessWindow(words.length);
          // Reference: age of each candidate, with unseen words at (index - n).
          const aged = words
            .map((w, i) => {
              const at = lastPicks.find((p) => p.word === w)?.at ?? i - words.length;
              return { w, i, age: pickCount - at };
            })
            .filter((x) => x.w !== last && x.age >= k)
            .sort((x, y) => y.age - x.age || x.i - y.i);
          const expected = aged[0]?.w ?? null;
          expect(overdueWord(words, s, last)).toBe(expected);
          if (expected !== null) {
            expect(chooseNextWord(words, buildCards(dues), s, 1000, last, seeded(seed))).toBe(expected);
          }
        },
      ),
    );
  });

  it('P15: the engine-style session keeps every age below K + 1 and has at most one overdue word', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 12 }),
        fc.array(fc.boolean(), { minLength: 1, maxLength: 40 }),
        (size, answers) => {
          const words = Array.from({ length: size }, (_, i) => `w${i}`);
          const k = fairnessWindow(size);
          const cards = new Map<string, SrsCard>();
          let s = emptySession();
          let last: string | null = null;
          for (let i = 0; i < 6 * k; i++) {
            // Count the words whose age is at least K: never more than one.
            let overdue = 0;
            words.forEach((w, j) => {
              const at = s.lastPicks.find((p) => p.word === w)?.at ?? j - size;
              if (s.pickCount - at >= k) overdue++;
              expect(s.pickCount - at).toBeLessThanOrEqual(k);
            });
            expect(overdue).toBeLessThanOrEqual(1);
            const w = chooseNextWord(words, cards, s, NOW + i, last, constant(0));
            if (w === null) throw new Error('unexpected null');
            s = afterPick(s, w);
            const miss = answers[i % answers.length] === false;
            cards.set(w, applyOutcome(cards.get(w), PACK, w, miss ? 'missed' : 'correct', NOW + i));
            s = miss ? afterMiss(s, w, size, constant(0)) : afterCorrect(s, w);
            last = w;
          }
        },
      ),
    );
  });
});
