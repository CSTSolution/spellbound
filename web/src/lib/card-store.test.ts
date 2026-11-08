/**
 * Tests for web/src/lib/card-store.ts (memory store and sanitiseCard).
 * Properties P9 and P10 (memory part) and P13 from the practice-engine design.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { createMemoryCardStore, sanitiseCard } from './card-store.js';
import { summarisePack } from '../../../shared/logic/pack-summary.js';
import type { SrsCard } from '../../../shared/types/index.js';

function makeCard(over: Partial<SrsCard> = {}): SrsCard {
  return {
    packId: 'level-1',
    word: 'cat',
    intervalDays: 3,
    easeFactor: 2.5,
    dueAt: 1000,
    streak: 2,
    ...over,
  };
}

const validCardArb: fc.Arbitrary<SrsCard> = fc
  .record({
    packId: fc.constantFrom('p1', 'p2', 'p3', 'p4'),
    word: fc.stringMatching(/^[a-z'-]{1,40}$/),
    intervalDays: fc.integer({ min: 0, max: 400 }),
    easeFactor: fc.double({ min: 1.3, max: 2.5, noNaN: true, noDefaultInfinity: true }),
    dueAt: fc.integer({ min: 0, max: 2_000_000_000_000 }),
    streak: fc.integer({ min: 0, max: 100 }),
    lastMissed: fc.option(fc.integer({ min: 0, max: 2_000_000_000_000 }), { nil: undefined }),
    lastSeen: fc.option(fc.integer({ min: 0, max: 2_000_000_000_000 }), { nil: undefined }),
  })
  .map(({ lastMissed, lastSeen, ...rest }) => ({
    ...rest,
    ...(lastMissed === undefined ? {} : { lastMissedAt: lastMissed }),
    ...(lastSeen === undefined ? {} : { lastSeenAt: lastSeen }),
  }));

/** Keep the last card for each (packId, word), as a store would. */
function lastWins(cards: readonly SrsCard[]): Map<string, SrsCard> {
  const m = new Map<string, SrsCard>();
  for (const c of cards) m.set(`${c.packId}\u0000${c.word}`, c);
  return m;
}

function byWord(a: SrsCard, b: SrsCard): number {
  return a.word < b.word ? -1 : a.word > b.word ? 1 : 0;
}

describe('memory card store — examples', () => {
  it('an empty pack loads as an empty list', async () => {
    expect(await createMemoryCardStore().loadPack('x')).toEqual([]);
  });

  it('save then load returns the card', async () => {
    const store = createMemoryCardStore();
    await store.saveCard(makeCard());
    expect(await store.loadPack('level-1')).toEqual([makeCard()]);
  });

  it('a later save of the same key replaces the earlier one', async () => {
    const store = createMemoryCardStore();
    await store.saveCard(makeCard({ streak: 1 }));
    await store.saveCard(makeCard({ streak: 5, lastMissedAt: 77 }));
    expect(await store.loadPack('level-1')).toEqual([makeCard({ streak: 5, lastMissedAt: 77 })]);
  });

  it('the same word in two packs is two cards', async () => {
    const store = createMemoryCardStore();
    await store.saveCard(makeCard({ packId: 'a', streak: 1 }));
    await store.saveCard(makeCard({ packId: 'b', streak: 2 }));
    expect((await store.loadPack('a'))[0]?.streak).toBe(1);
    expect((await store.loadPack('b'))[0]?.streak).toBe(2);
  });

  it('cards are returned sorted by word', async () => {
    const store = createMemoryCardStore();
    for (const w of ['pear', 'apple', 'fig']) await store.saveCard(makeCard({ word: w }));
    expect((await store.loadPack('level-1')).map((c) => c.word)).toEqual(['apple', 'fig', 'pear']);
  });

  it('deletePack removes that pack only', async () => {
    const store = createMemoryCardStore();
    await store.saveCard(makeCard({ packId: 'a' }));
    await store.saveCard(makeCard({ packId: 'b' }));
    await store.deletePack('a');
    expect(await store.loadPack('a')).toEqual([]);
    expect(await store.loadPack('b')).toHaveLength(1);
  });

  it('deleting a pack that does not exist is fine', async () => {
    await expect(createMemoryCardStore().deletePack('nope')).resolves.toBeUndefined();
  });

  it('stores copies: changing the saved or the loaded card does not change the store', async () => {
    const store = createMemoryCardStore();
    const saved = makeCard();
    await store.saveCard(saved);
    saved.streak = 99;
    const loaded = await store.loadPack('level-1');
    expect(loaded[0]?.streak).toBe(2);
    if (loaded[0] !== undefined) loaded[0].streak = 50;
    expect((await store.loadPack('level-1'))[0]?.streak).toBe(2);
  });
});

describe('sanitiseCard — rules', () => {
  it('accepts a valid card and returns an equal card', () => {
    expect(sanitiseCard(makeCard(), 'level-1')).toEqual(makeCard());
    expect(sanitiseCard(makeCard({ lastMissedAt: 0 }), 'level-1')).toEqual(makeCard({ lastMissedAt: 0 }));
  });

  it('rejects non-objects', () => {
    for (const v of [null, undefined, 5, 'x', true, []]) {
      expect(sanitiseCard(v, 'level-1')).toBeNull();
    }
  });

  it('rejects a card of another pack', () => {
    expect(sanitiseCard(makeCard({ packId: 'other' }), 'level-1')).toBeNull();
  });

  it('rejects an empty, too long or non-string word', () => {
    expect(sanitiseCard(makeCard({ word: '' }), 'level-1')).toBeNull();
    expect(sanitiseCard(makeCard({ word: 'a'.repeat(41) }), 'level-1')).toBeNull();
    expect(sanitiseCard(makeCard({ word: 'a'.repeat(40) }), 'level-1')).not.toBeNull();
    expect(sanitiseCard({ ...makeCard(), word: 5 }, 'level-1')).toBeNull();
  });

  it('rejects intervalDays and streak that are not non-negative integers', () => {
    for (const v of [-1, 1.5, NaN, Infinity, '3']) {
      expect(sanitiseCard({ ...makeCard(), intervalDays: v }, 'level-1')).toBeNull();
      expect(sanitiseCard({ ...makeCard(), streak: v }, 'level-1')).toBeNull();
    }
  });

  it('rejects dueAt that is negative or not finite', () => {
    for (const v of [-1, NaN, Infinity, '1']) {
      expect(sanitiseCard({ ...makeCard(), dueAt: v }, 'level-1')).toBeNull();
    }
    expect(sanitiseCard(makeCard({ dueAt: 0 }), 'level-1')).not.toBeNull();
  });

  it('clamps easeFactor to [1.3, 2.5] and rejects non-finite values', () => {
    expect(sanitiseCard(makeCard({ easeFactor: 0.2 }), 'level-1')?.easeFactor).toBe(1.3);
    expect(sanitiseCard(makeCard({ easeFactor: 9 }), 'level-1')?.easeFactor).toBe(2.5);
    expect(sanitiseCard({ ...makeCard(), easeFactor: NaN }, 'level-1')).toBeNull();
    expect(sanitiseCard({ ...makeCard(), easeFactor: Infinity }, 'level-1')).toBeNull();
    expect(sanitiseCard({ ...makeCard(), easeFactor: '2' }, 'level-1')).toBeNull();
  });

  it('rejects an invalid lastMissedAt but accepts an absent one', () => {
    for (const v of [-1, NaN, Infinity, '5', null]) {
      expect(sanitiseCard({ ...makeCard(), lastMissedAt: v }, 'level-1')).toBeNull();
    }
    expect(sanitiseCard(makeCard(), 'level-1')).not.toBeNull();
  });

  it('keeps a valid lastSeenAt, accepts an absent one, drops the record for an invalid one (PV-9.1)', () => {
    expect(sanitiseCard(makeCard({ lastSeenAt: 0 }), 'level-1')).toEqual(makeCard({ lastSeenAt: 0 }));
    expect(sanitiseCard(makeCard({ lastSeenAt: 1234 }), 'level-1')).toEqual(makeCard({ lastSeenAt: 1234 }));
    for (const v of [-1, NaN, Infinity, -Infinity, '5', null, {}]) {
      expect(sanitiseCard({ ...makeCard(), lastSeenAt: v }, 'level-1')).toBeNull();
    }
    expect('lastSeenAt' in (sanitiseCard(makeCard(), 'level-1') ?? {})).toBe(false);
  });

  it('drops unknown fields', () => {
    const out = sanitiseCard({ ...makeCard(), name: 'Sam', answer: 'cta' }, 'level-1');
    expect(out).toEqual(makeCard());
    expect(Object.keys(out ?? {}).sort()).toEqual(
      ['dueAt', 'easeFactor', 'intervalDays', 'packId', 'streak', 'word'],
    );
  });

  it('does not throw when a getter throws', () => {
    const evil = {
      get word(): string {
        throw new Error('boom');
      },
    };
    expect(sanitiseCard(evil, 'level-1')).toBeNull();
  });
});

describe('card store — properties', () => {
  it('P9: save then load round-trips; a later save of the same key wins (memory)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(validCardArb, { maxLength: 30 }), async (cards) => {
        const store = createMemoryCardStore();
        for (const c of cards) await store.saveCard(c);
        const expected = [...lastWins(cards).values()];
        for (const packId of ['p1', 'p2', 'p3', 'p4']) {
          const want = expected.filter((c) => c.packId === packId).sort(byWord);
          expect(await store.loadPack(packId)).toEqual(want);
        }
      }),
    );
  });

  it('P10: deleting one pack leaves every other pack as it was (memory)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(validCardArb, { maxLength: 30 }),
        fc.constantFrom('p1', 'p2', 'p3', 'p4'),
        async (cards, victim) => {
          const store = createMemoryCardStore();
          for (const c of cards) await store.saveCard(c);
          const before = new Map<string, SrsCard[]>();
          for (const p of ['p1', 'p2', 'p3', 'p4']) before.set(p, await store.loadPack(p));
          await store.deletePack(victim);
          for (const p of ['p1', 'p2', 'p3', 'p4']) {
            expect(await store.loadPack(p)).toEqual(p === victim ? [] : before.get(p));
          }
        },
      ),
    );
  });

  it('P13: sanitiseCard never throws and only returns clean cards', () => {
    const weird = fc.oneof(
      fc.anything(),
      fc.double(),
      fc.string(),
      fc.constantFrom(NaN, Infinity, -Infinity, -1, 1.5, null, undefined),
    );
    const messy = fc.record(
      {
        packId: fc.oneof(fc.constant('p1'), weird),
        word: fc.oneof(fc.string({ maxLength: 60 }), weird),
        intervalDays: weird,
        easeFactor: weird,
        dueAt: weird,
        streak: weird,
        lastMissedAt: weird,
        lastSeenAt: weird,
        extra: weird,
      },
      { requiredKeys: [] },
    );
    fc.assert(
      fc.property(fc.oneof(fc.anything(), messy), (raw) => {
        const out = sanitiseCard(raw, 'p1');
        if (out === null) return;
        expect(out.packId).toBe('p1');
        expect(out.word.length).toBeGreaterThanOrEqual(1);
        expect(out.word.length).toBeLessThanOrEqual(40);
        expect(Number.isInteger(out.intervalDays) && out.intervalDays >= 0).toBe(true);
        expect(Number.isInteger(out.streak) && out.streak >= 0).toBe(true);
        expect(Number.isFinite(out.dueAt) && out.dueAt >= 0).toBe(true);
        expect(out.easeFactor).toBeGreaterThanOrEqual(1.3);
        expect(out.easeFactor).toBeLessThanOrEqual(2.5);
        if (out.lastMissedAt !== undefined) {
          expect(Number.isFinite(out.lastMissedAt) && out.lastMissedAt >= 0).toBe(true);
        }
        if (out.lastSeenAt !== undefined) {
          expect(Number.isFinite(out.lastSeenAt) && out.lastSeenAt >= 0).toBe(true);
        }
        const allowed = ['dueAt', 'easeFactor', 'intervalDays', 'lastMissedAt', 'lastSeenAt', 'packId', 'streak', 'word'];
        for (const k of Object.keys(out)) expect(allowed).toContain(k);
      }),
    );
  });

  it('P13: a valid card comes back equal', () => {
    fc.assert(
      fc.property(validCardArb, (card) => {
        expect(sanitiseCard(card, card.packId)).toEqual(card);
      }),
    );
  });
});

describe('card store — parent view properties', () => {
  it('PV-P12: a valid lastSeenAt survives sanitiseCard and a save/load round trip', async () => {
    await fc.assert(
      fc.asyncProperty(
        validCardArb,
        fc.integer({ min: 0, max: 2_000_000_000_000 }),
        async (base, seen) => {
          const withSeen: SrsCard = { ...base, lastSeenAt: seen };
          expect(sanitiseCard(withSeen, withSeen.packId)).toEqual(withSeen);
          const store = createMemoryCardStore();
          await store.saveCard(withSeen);
          expect(await store.loadPack(withSeen.packId)).toEqual([withSeen]);
        },
      ),
    );
  });

  it('PV-P12: an invalid lastSeenAt drops the record; unknown fields are still dropped', () => {
    fc.assert(
      fc.property(
        validCardArb,
        fc.oneof(
          fc.integer({ min: -1000, max: -1 }),
          fc.constantFrom(NaN, Infinity, -Infinity),
          fc.string(),
          fc.constant(null),
          fc.boolean(),
        ),
        (base, bad) => {
          expect(sanitiseCard({ ...base, lastSeenAt: bad }, base.packId)).toBeNull();
          const out = sanitiseCard({ ...base, nickname: 'x' }, base.packId);
          expect(out !== null && 'nickname' in out).toBe(false);
        },
      ),
    );
  });

  it('PV-P8: resetting one pack makes it all "new" and leaves other packs as they were', async () => {
    const PACKS = ['p1', 'p2', 'p3', 'p4'];
    await fc.assert(
      fc.asyncProperty(
        fc.array(validCardArb, { maxLength: 30 }),
        fc.constantFrom(...PACKS),
        async (cards, victim) => {
          const store = createMemoryCardStore();
          for (const c of cards) await store.saveCard(c);
          const before = new Map<string, SrsCard[]>();
          for (const p of PACKS) before.set(p, await store.loadPack(p));
          const victimWords = (before.get(victim) ?? []).map((c) => c.word);

          await store.deletePack(victim);

          const after = summarisePack(victimWords, await store.loadPack(victim), 1_700_000_000_000);
          expect(after.counts.new).toBe(after.total);
          expect(after.tricky).toEqual([]);
          expect(after.trickyMore).toBe(0);
          expect(after.practisedThisWeek).toBe(0);
          for (const p of PACKS) {
            if (p !== victim) expect(await store.loadPack(p)).toEqual(before.get(p));
          }
        },
      ),
    );
  });
});
