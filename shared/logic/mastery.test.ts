/**
 * Tests for shared/logic/mastery.ts (property P8 in design.md section 8).
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { classifyCard, type Mastery } from './mastery.js';
import { DAY_MS } from './srs.js';
import type { SrsCard } from '../types/index.js';

const NOW = 1_700_000_000_000;

function makeCard(over: Partial<SrsCard> = {}): SrsCard {
  return {
    packId: 'level-1',
    word: 'cat',
    intervalDays: 3,
    easeFactor: 2.5,
    dueAt: NOW + DAY_MS,
    streak: 1,
    ...over,
  };
}

describe('mastery — examples', () => {
  it('no card is new', () => {
    expect(classifyCard(undefined, NOW)).toBe('new');
  });

  it('a default card (interval 0) is new', () => {
    expect(classifyCard(makeCard({ intervalDays: 0, streak: 0 }), NOW)).toBe('new');
  });

  it('a card with streak 1 and no trouble is learning', () => {
    expect(classifyCard(makeCard(), NOW)).toBe('learning');
  });

  it('streak 2 is learning, streak 3 is mastered', () => {
    expect(classifyCard(makeCard({ streak: 2 }), NOW)).toBe('learning');
    expect(classifyCard(makeCard({ streak: 3 }), NOW)).toBe('mastered');
  });

  it('a miss less than 7 days ago is tricky', () => {
    expect(classifyCard(makeCard({ streak: 5, lastMissedAt: NOW - DAY_MS }), NOW)).toBe('tricky');
  });

  it('exactly 7 days since the miss is not recent', () => {
    expect(classifyCard(makeCard({ streak: 5, lastMissedAt: NOW - 7 * DAY_MS }), NOW)).toBe('mastered');
    expect(classifyCard(makeCard({ streak: 5, lastMissedAt: NOW - 7 * DAY_MS + 1 }), NOW)).toBe('tricky');
  });

  it('ease 2.0 is not tricky, ease 1.99 is', () => {
    expect(classifyCard(makeCard({ easeFactor: 2.0 }), NOW)).toBe('learning');
    expect(classifyCard(makeCard({ easeFactor: 1.99 }), NOW)).toBe('tricky');
  });

  it('float noise around the cutoff does not change the label (PV-8.3)', () => {
    expect(classifyCard(makeCard({ easeFactor: 1.9999999999999998 }), NOW)).toBe('learning');
    expect(classifyCard(makeCard({ easeFactor: 2.0999999999999996 }), NOW)).toBe('learning');
    expect(classifyCard(makeCard({ easeFactor: 1.99 }), NOW)).toBe('tricky');
    expect(classifyCard(makeCard({ easeFactor: 2.0 }), NOW)).toBe('learning');
  });

  it('lastMissedAt absent or 0 means never missed', () => {
    expect(classifyCard(makeCard({ streak: 4 }), NOW)).toBe('mastered');
    expect(classifyCard(makeCard({ streak: 4, lastMissedAt: 0 }), NOW)).toBe('mastered');
  });

  it('lastMissedAt in the future counts as a recent miss and does not throw', () => {
    expect(classifyCard(makeCard({ lastMissedAt: NOW + DAY_MS }), NOW)).toBe('tricky');
  });

  it('tricky wins over mastered and over new', () => {
    expect(classifyCard(makeCard({ streak: 9, easeFactor: 1.5 }), NOW)).toBe('tricky');
    expect(classifyCard(makeCard({ intervalDays: 0, streak: 0, easeFactor: 1.5 }), NOW)).toBe('tricky');
  });

  it('interval 0 is new even with a high streak when not tricky', () => {
    expect(classifyCard(makeCard({ intervalDays: 0, streak: 5 }), NOW)).toBe('new');
  });
});

// Reference implementation written from PRAC-4.2 to 4.5 (not copied from the code).
function reference(card: SrsCard | undefined, now: number): Mastery {
  if (card === undefined) return 'new';
  const everMissed = card.lastMissedAt !== undefined && card.lastMissedAt !== 0;
  const ageMs = everMissed ? now - (card.lastMissedAt as number) : Infinity;
  const tricky = ageMs < 7 * 24 * 60 * 60 * 1000 || Math.round(card.easeFactor * 100) / 100 < 2.0;
  if (tricky) return 'tricky';
  if (card.intervalDays === 0) return 'new';
  return card.streak >= 3 ? 'mastered' : 'learning';
}

describe('mastery — property P8', () => {
  const cardArb: fc.Arbitrary<SrsCard> = fc
    .record({
      intervalDays: fc.integer({ min: 0, max: 400 }),
      easeFactor: fc.double({ min: 1.3, max: 2.5, noNaN: true, noDefaultInfinity: true }),
      streak: fc.integer({ min: 0, max: 50 }),
      dueAt: fc.integer({ min: 0, max: 2_000_000_000_000 }),
      // Offset of the last miss from NOW in days: absent, 0, past or future.
      missKind: fc.constantFrom('absent', 'zero', 'offset'),
      missOffsetMs: fc.integer({ min: -30 * DAY_MS, max: 30 * DAY_MS }),
    })
    .map(({ missKind, missOffsetMs, ...rest }) => {
      const base: SrsCard = { packId: 'p', word: 'w', ...rest };
      if (missKind === 'zero') return { ...base, lastMissedAt: 0 };
      if (missKind === 'offset') return { ...base, lastMissedAt: Math.max(1, NOW - missOffsetMs) };
      return base;
    });

  it('gives exactly one of four labels, matches the reference, and mastered implies not tricky', () => {
    const labels: Mastery[] = ['new', 'learning', 'tricky', 'mastered'];
    fc.assert(
      fc.property(cardArb, fc.integer({ min: 0, max: 2_000_000_000_000 }), (card, now) => {
        const got = classifyCard(card, now);
        expect(labels).toContain(got);
        expect(got).toBe(reference(card, now));
        if (got === 'mastered') {
          expect(card.streak).toBeGreaterThanOrEqual(3);
          expect(card.easeFactor).toBeGreaterThanOrEqual(1.995); // rounds to 2.0 or more (PV-8.3)
        }
      }),
    );
  });

  it('also matches the reference around NOW and for undefined', () => {
    fc.assert(
      fc.property(cardArb, (card) => {
        expect(classifyCard(card, NOW)).toBe(reference(card, NOW));
      }),
    );
    expect(classifyCard(undefined, 0)).toBe('new');
  });
});

describe('mastery — PV-P6 cutoff safe against float noise', () => {
  it('a card at k/100 plus tiny noise is tricky if and only if k < 200', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 130, max: 250 }),
        fc.oneof(fc.constant(0), fc.double({ min: -1e-9, max: 1e-9, noNaN: true })),
        (k, d) => {
          const card = makeCard({ easeFactor: k / 100 + d, streak: 5, intervalDays: 10 });
          expect(classifyCard(card, NOW) === 'tricky').toBe(k < 200);
        },
      ),
    );
  });
});
