/**
 * Tests for shared/logic/srs.ts
 *
 * Property-based tests (P1–P5) use fast-check.
 * Example-based tests cover edge cases and concrete SM-2 calculations.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  scheduleCorrect,
  scheduleIncorrect,
  roundEase,
  DAY_MS,
  MIN_EASE,
  MAX_EASE,
} from './srs.js';
import { applyOutcome, newCard as freshCard } from './practice.js';
import type { SrsCard } from '../types/index.js';

// ---------------------------------------------------------------------------
// Helpers / Arbitraries
// ---------------------------------------------------------------------------

/**
 * Arbitrary for a valid SrsCard.
 * intervalDays ≥ 1, easeFactor in [1.3, 2.5], streak ≥ 0.
 *
 * fc.double is used for easeFactor because JS numbers are 64-bit doubles;
 * noDefaultInfinity and noNaN ensure the value stays in a sane range.
 */
const validCardArb: fc.Arbitrary<SrsCard> = fc.record({
  word: fc.stringMatching(/^[a-z]{1,20}$/),
  packId: fc.stringMatching(/^[a-z0-9\-]{1,20}$/),
  intervalDays: fc.integer({ min: 1, max: 365 }),
  easeFactor: fc.double({ min: MIN_EASE, max: MAX_EASE, noNaN: true, noDefaultInfinity: true }),
  dueAt: fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }),
  streak: fc.integer({ min: 0, max: 100 }),
});

/** A fixed "now" timestamp for deterministic tests. */
const NOW = 1_700_000_000_000;

// ---------------------------------------------------------------------------
// Property-based tests
// ---------------------------------------------------------------------------

describe('srs — property-based', () => {
  it(
    'srs P1: after a correct answer, newCard.intervalDays >= card.intervalDays for intervalDays >= 1',
    () => {
      fc.assert(
        fc.property(validCardArb, (card) => {
          const newCard = scheduleCorrect(card, NOW);
          expect(newCard.intervalDays).toBeGreaterThanOrEqual(card.intervalDays);
        }),
      );
    },
  );

  it('srs P2: after an incorrect answer, newCard.intervalDays === 1 regardless of prior interval', () => {
    fc.assert(
      fc.property(validCardArb, (card) => {
        const newCard = scheduleIncorrect(card, NOW);
        expect(newCard.intervalDays).toBe(1);
      }),
    );
  });

  it('srs P3: easeFactor stays in [1.3, 2.5] after any sequence of correct/incorrect answers', () => {
    // Sequence of booleans: true = correct, false = incorrect.
    const outcomeSeqArb = fc.array(fc.boolean(), { minLength: 1, maxLength: 50 });

    fc.assert(
      fc.property(validCardArb, outcomeSeqArb, (initialCard, outcomes) => {
        let card = initialCard;
        for (const correct of outcomes) {
          card = correct
            ? scheduleCorrect(card, NOW)
            : scheduleIncorrect(card, NOW);

          expect(card.easeFactor).toBeGreaterThanOrEqual(MIN_EASE);
          expect(card.easeFactor).toBeLessThanOrEqual(MAX_EASE);
        }
      }),
    );
  });

  it('srs P4: dueAt is always strictly greater than now', () => {
    fc.assert(
      fc.property(
        validCardArb,
        // Use a safe integer range to avoid overflow in dueAt calculation.
        fc.integer({ min: 0, max: 2_000_000_000_000 }),
        fc.boolean(),
        (card, now, correct) => {
          const newCard = correct
            ? scheduleCorrect(card, now)
            : scheduleIncorrect(card, now);
          expect(newCard.dueAt).toBeGreaterThan(now);
        },
      ),
    );
  });

  it('srs P5: after correct, streak increases by 1; after incorrect, streak resets to 0', () => {
    fc.assert(
      fc.property(validCardArb, fc.boolean(), (card, correct) => {
        if (correct) {
          const newCard = scheduleCorrect(card, NOW);
          expect(newCard.streak).toBe(card.streak + 1);
        } else {
          const newCard = scheduleIncorrect(card, NOW);
          expect(newCard.streak).toBe(0);
        }
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Example-based tests
// ---------------------------------------------------------------------------

describe('srs — examples', () => {
  /** A concrete "new card" (first time seen). */
  const newCard: SrsCard = {
    word: 'cat',
    packId: 'level-1',
    intervalDays: 1,
    easeFactor: 2.5,
    dueAt: 0,
    streak: 0,
  };

  it('first correct answer with ease 2.5: interval becomes 3 (round(1 * 2.5))', () => {
    // round(1 * 2.5) = 3, max(1, 3) = 3
    const result = scheduleCorrect(newCard, NOW);
    expect(result.intervalDays).toBe(3);
    // ease capped at MAX_EASE: 2.5 + 0.1 → 2.5 (capped)
    expect(result.easeFactor).toBeCloseTo(MAX_EASE);
    expect(result.streak).toBe(1);
    expect(result.dueAt).toBe(NOW + 3 * DAY_MS);
  });

  it('incorrect answer resets to day 1 and lowers ease by 0.2', () => {
    const card: SrsCard = { ...newCard, intervalDays: 30, easeFactor: 2.5, streak: 10 };
    const result = scheduleIncorrect(card, NOW);
    expect(result.intervalDays).toBe(1);
    expect(result.easeFactor).toBeCloseTo(2.3);
    expect(result.streak).toBe(0);
    expect(result.dueAt).toBe(NOW + DAY_MS);
  });

  it('easeFactor does not drop below MIN_EASE (1.3) after many incorrect answers', () => {
    let card: SrsCard = { ...newCard, easeFactor: 1.3 };
    for (let i = 0; i < 20; i++) {
      card = scheduleIncorrect(card, NOW);
    }
    expect(card.easeFactor).toBeCloseTo(MIN_EASE);
  });

  it('easeFactor does not exceed MAX_EASE (2.5) after many correct answers', () => {
    let card: SrsCard = { ...newCard, easeFactor: 2.5 };
    for (let i = 0; i < 20; i++) {
      card = scheduleCorrect(card, NOW);
    }
    expect(card.easeFactor).toBeCloseTo(MAX_EASE);
  });

  it('dueAt is exactly now + newIntervalDays * DAY_MS after correct answer', () => {
    const card: SrsCard = { ...newCard, intervalDays: 7, easeFactor: 1.5 };
    // newInterval = max(1, round(7 * 1.5)) = max(1, 11) = 11
    const result = scheduleCorrect(card, NOW);
    expect(result.intervalDays).toBe(11);
    expect(result.dueAt).toBe(NOW + 11 * DAY_MS);
  });

  it('dueAt after incorrect answer is exactly now + 1 day', () => {
    const card: SrsCard = { ...newCard, intervalDays: 100 };
    const result = scheduleIncorrect(card, NOW);
    expect(result.dueAt).toBe(NOW + DAY_MS);
  });

  it('scheduleCorrect does not mutate the original card (returns new object)', () => {
    const original: SrsCard = { ...newCard };
    scheduleCorrect(newCard, NOW);
    expect(newCard).toEqual(original);
  });

  it('scheduleIncorrect does not mutate the original card (returns new object)', () => {
    const original: SrsCard = { ...newCard };
    scheduleIncorrect(newCard, NOW);
    expect(newCard).toEqual(original);
  });

  it('streak accumulates correctly over 5 consecutive correct answers', () => {
    let card: SrsCard = { ...newCard, streak: 0 };
    for (let i = 1; i <= 5; i++) {
      card = scheduleCorrect(card, NOW);
      expect(card.streak).toBe(i);
    }
  });

  it('streak resets to 0 after a single incorrect following many correct answers', () => {
    let card: SrsCard = { ...newCard, streak: 0 };
    for (let i = 0; i < 5; i++) card = scheduleCorrect(card, NOW);
    expect(card.streak).toBe(5);
    card = scheduleIncorrect(card, NOW);
    expect(card.streak).toBe(0);
  });

  it('scheduleCorrect and scheduleIncorrect keep a given lastMissedAt', () => {
    const card: SrsCard = { ...newCard, lastMissedAt: 12345 };
    expect(scheduleCorrect(card, NOW).lastMissedAt).toBe(12345);
    expect(scheduleIncorrect(card, NOW).lastMissedAt).toBe(12345);
  });

  it('min interval is 1 — ease 1.3 and interval 1 stays at 1', () => {
    const card: SrsCard = { ...newCard, intervalDays: 1, easeFactor: 1.3 };
    // round(1 * 1.3) = 1, max(1, 1) = 1
    const result = scheduleCorrect(card, NOW);
    expect(result.intervalDays).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// parent-view: easeFactor rounding (PV-8)
// ---------------------------------------------------------------------------

describe('srs — easeFactor rounding (PV-8)', () => {
  const base: SrsCard = {
    word: 'cat',
    packId: 'level-1',
    intervalDays: 1,
    easeFactor: 2.5,
    dueAt: 0,
    streak: 0,
  };

  it('two misses from 2.5 give exactly 2.1', () => {
    const twice = scheduleIncorrect(scheduleIncorrect(base, NOW), NOW);
    expect(twice.easeFactor).toBe(2.1);
  });

  it('1.9 and one correct answer give exactly 2.0', () => {
    expect(scheduleCorrect({ ...base, easeFactor: 1.9 }, NOW).easeFactor).toBe(2.0);
  });

  it('stays within the bounds 1.3 and 2.5', () => {
    expect(scheduleIncorrect({ ...base, easeFactor: 1.3 }, NOW).easeFactor).toBe(1.3);
    expect(scheduleIncorrect({ ...base, easeFactor: 1.4 }, NOW).easeFactor).toBe(1.3);
    expect(scheduleCorrect({ ...base, easeFactor: 2.5 }, NOW).easeFactor).toBe(2.5);
    expect(scheduleCorrect({ ...base, easeFactor: 2.45 }, NOW).easeFactor).toBe(2.5);
  });

  it('keeps lastSeenAt and lastMissedAt', () => {
    const card: SrsCard = { ...base, lastSeenAt: 77, lastMissedAt: 55 };
    for (const out of [scheduleCorrect(card, NOW), scheduleIncorrect(card, NOW)]) {
      expect(out.lastSeenAt).toBe(77);
      expect(out.lastMissedAt).toBe(55);
    }
  });

  it('roundEase rounds to 2 decimals', () => {
    expect(roundEase(2.0999999999999996)).toBe(2.1);
    expect(roundEase(1.9999999999999998)).toBe(2);
    expect(roundEase(1.994)).toBe(1.99);
  });

  it('PV-P5: any outcome sequence stays in bounds, has 2 decimals, and equals the whole-hundredths reference', () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 100 }), (outcomes) => {
        let card: SrsCard | undefined;
        let e = 250; // reference, whole hundredths
        let t = NOW;
        for (const correct of outcomes) {
          t += 1000;
          card = applyOutcome(card, 'p', 'w', correct ? 'correct' : 'missed', t);
          e = correct ? Math.min(250, e + 10) : Math.max(130, e - 20);
          expect(card.easeFactor).toBeGreaterThanOrEqual(1.3);
          expect(card.easeFactor).toBeLessThanOrEqual(2.5);
          expect(roundEase(card.easeFactor)).toBe(card.easeFactor);
          expect(Number(card.easeFactor.toFixed(2))).toBe(card.easeFactor);
          expect(card.easeFactor).toBe(e / 100);
        }
      }),
    );
  });

  it('PV-P5: roundEase is idempotent', () => {
    fc.assert(
      fc.property(fc.double({ min: -10, max: 10, noNaN: true, noDefaultInfinity: true }), (x) => {
        expect(roundEase(roundEase(x))).toBe(roundEase(x));
      }),
    );
  });

  it('PV-P5: a new card starts at 2.5', () => {
    expect(freshCard('p', 'w').easeFactor).toBe(2.5);
  });
});
