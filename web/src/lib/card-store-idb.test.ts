/**
 * Tests for web/src/lib/card-store-idb.ts
 *
 * `fake-indexeddb` is imported here only (never in production code).
 * Each test gets a fresh IDBFactory. Properties P9, P10, P11.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { IDBFactory as FakeFactory, IDBKeyRange as FakeKeyRange } from 'fake-indexeddb';
import { CardStoreUnavailable, createIdbCardStore } from './card-store-idb.js';
import { createMemoryCardStore, type CardStore } from './card-store.js';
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

function freshStore(factory: IDBFactory = new FakeFactory()): CardStore {
  return createIdbCardStore({ factory, keyRange: FakeKeyRange });
}

/** Put a raw record into the `cards` store, bypassing the store's own checks. */
async function rawPut(factory: IDBFactory, record: unknown): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open('spellbound', 1);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new Error('open failed'));
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('cards', 'readwrite');
    tx.objectStore('cards').put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(new Error('put failed'));
  });
  db.close();
}

afterEach(() => {
  vi.useRealTimers();
});

describe('idb card store — examples', () => {
  it('an empty pack loads as an empty list', async () => {
    expect(await freshStore().loadPack('nope')).toEqual([]);
  });

  it('save then load round-trips, including lastMissedAt and lastSeenAt', async () => {
    const store = freshStore();
    await store.saveCard(makeCard({ lastMissedAt: 555, lastSeenAt: 600 }));
    expect(await store.loadPack('level-1')).toEqual([makeCard({ lastMissedAt: 555, lastSeenAt: 600 })]);
  });

  it('a later save of the same key replaces the earlier one', async () => {
    const store = freshStore();
    await store.saveCard(makeCard({ streak: 1 }));
    await store.saveCard(makeCard({ streak: 7 }));
    expect(await store.loadPack('level-1')).toEqual([makeCard({ streak: 7 })]);
  });

  it('data survives a new store on the same factory', async () => {
    const factory = new FakeFactory();
    await freshStore(factory).saveCard(makeCard());
    expect(await freshStore(factory).loadPack('level-1')).toEqual([makeCard()]);
  });

  it('deletePack removes that pack only', async () => {
    const store = freshStore();
    await store.saveCard(makeCard({ packId: 'a' }));
    await store.saveCard(makeCard({ packId: 'a', word: 'dog' }));
    await store.saveCard(makeCard({ packId: 'b' }));
    await store.deletePack('a');
    expect(await store.loadPack('a')).toEqual([]);
    expect(await store.loadPack('b')).toHaveLength(1);
  });

  it('a pack id that is a prefix of another does not leak into it', async () => {
    const store = freshStore();
    await store.saveCard(makeCard({ packId: 'level' }));
    await store.saveCard(makeCard({ packId: 'level-1' }));
    expect(await store.loadPack('level')).toHaveLength(1);
    await store.deletePack('level');
    expect(await store.loadPack('level-1')).toHaveLength(1);
  });

  it('cards come back in key order (by word, code-unit order)', async () => {
    const store = freshStore();
    for (const w of ['pear', 'Zed', 'apple', "o'neil", 'fig']) {
      await store.saveCard(makeCard({ word: w }));
    }
    expect((await store.loadPack('level-1')).map((c) => c.word)).toEqual([
      'Zed',
      'apple',
      'fig',
      "o'neil",
      'pear',
    ]);
  });

  it('invalid records are dropped and ease is clamped on load', async () => {
    const factory = new FakeFactory();
    const store = freshStore(factory);
    await store.saveCard(makeCard({ word: 'good' }));
    await rawPut(factory, { ...makeCard({ word: 'neg' }), intervalDays: -4 });
    await rawPut(factory, { ...makeCard({ word: 'nan' }), dueAt: NaN });
    await rawPut(factory, { ...makeCard({ word: 'text' }), streak: 'many' });
    await rawPut(factory, { ...makeCard({ word: 'wild' }), easeFactor: 9, name: 'Sam' });
    const loaded = await store.loadPack('level-1');
    expect(loaded.map((c) => c.word)).toEqual(['good', 'wild']);
    expect(loaded[1]?.easeFactor).toBe(2.5);
    expect(Object.keys(loaded[1] ?? {})).not.toContain('name');
  });

  it('rejects with CardStoreUnavailable when open throws', async () => {
    const factory = {
      open: () => {
        throw new Error('private mode');
      },
    } as unknown as IDBFactory;
    const store = createIdbCardStore({ factory, keyRange: FakeKeyRange });
    await expect(store.loadPack('x')).rejects.toBeInstanceOf(CardStoreUnavailable);
    await expect(store.saveCard(makeCard())).rejects.toBeInstanceOf(CardStoreUnavailable);
    await expect(store.deletePack('x')).rejects.toBeInstanceOf(CardStoreUnavailable);
  });

  it('rejects with CardStoreUnavailable when open is blocked', async () => {
    const req: { onblocked: (() => void) | null } = { onblocked: null };
    const factory = { open: () => req } as unknown as IDBFactory;
    const store = createIdbCardStore({ factory, keyRange: FakeKeyRange });
    const result = expect(store.loadPack('x')).rejects.toBeInstanceOf(CardStoreUnavailable);
    req.onblocked?.();
    await result;
  });

  it('rejects with CardStoreUnavailable when open never answers (after openTimeoutMs)', async () => {
    vi.useFakeTimers();
    const factory = { open: () => ({}) } as unknown as IDBFactory;
    const store = createIdbCardStore({ factory, keyRange: FakeKeyRange, openTimeoutMs: 500 });
    const result = expect(store.loadPack('x')).rejects.toBeInstanceOf(CardStoreUnavailable);
    await vi.advanceTimersByTimeAsync(499);
    await vi.advanceTimersByTimeAsync(2);
    await result;
  });

  it('rejects with CardStoreUnavailable when there is no key range available', async () => {
    const store = createIdbCardStore({ factory: new FakeFactory() });
    // Node has no global IDBKeyRange, so the store cannot build a pack range.
    if (typeof globalThis.IDBKeyRange === 'undefined') {
      await expect(store.loadPack('x')).rejects.toBeInstanceOf(CardStoreUnavailable);
    }
  });
});

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

const PACKS = ['p1', 'p2', 'p3'];
const WORDS = ['a', 'b', 'c', 'd', 'Z', "it's"];

const cardArb: fc.Arbitrary<SrsCard> = fc
  .record({
    packId: fc.constantFrom(...PACKS),
    word: fc.constantFrom(...WORDS),
    intervalDays: fc.integer({ min: 0, max: 400 }),
    easeFactor: fc.double({ min: 1.3, max: 2.5, noNaN: true, noDefaultInfinity: true }),
    dueAt: fc.integer({ min: 0, max: 2_000_000_000_000 }),
    streak: fc.integer({ min: 0, max: 100 }),
    lastMissed: fc.option(fc.integer({ min: 0, max: 2_000_000_000_000 }), { nil: undefined }),
  })
  .map(({ lastMissed, ...rest }) => (lastMissed === undefined ? rest : { ...rest, lastMissedAt: lastMissed }));

const RUNS = { numRuns: 30 };

describe('idb card store — properties', () => {
  it('P9: round-trip and replace match the memory store', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(cardArb, { maxLength: 20 }), async (cards) => {
        const idb = freshStore();
        const mem = createMemoryCardStore();
        for (const c of cards) {
          await idb.saveCard(c);
          await mem.saveCard(c);
        }
        for (const p of PACKS) {
          const got = await idb.loadPack(p);
          expect(got).toEqual(await mem.loadPack(p));
          // Later saves of the same key win.
          for (const c of got) {
            const last = [...cards].reverse().find((x) => x.packId === c.packId && x.word === c.word);
            expect(c).toEqual(last);
          }
        }
      }),
      RUNS,
    );
  });

  it('P10: deleting one pack leaves the others as they were', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(cardArb, { maxLength: 20 }),
        fc.constantFrom(...PACKS),
        async (cards, victim) => {
          const store = freshStore();
          for (const c of cards) await store.saveCard(c);
          const before = new Map<string, SrsCard[]>();
          for (const p of PACKS) before.set(p, await store.loadPack(p));
          await store.deletePack(victim);
          for (const p of PACKS) {
            expect(await store.loadPack(p)).toEqual(p === victim ? [] : before.get(p));
          }
        },
      ),
      RUNS,
    );
  });

  type Op =
    | { kind: 'save'; card: SrsCard }
    | { kind: 'load'; packId: string }
    | { kind: 'delete'; packId: string };

  const opArb: fc.Arbitrary<Op> = fc.oneof(
    cardArb.map((card): Op => ({ kind: 'save', card })),
    fc.constantFrom(...PACKS).map((packId): Op => ({ kind: 'load', packId })),
    fc.constantFrom(...PACKS).map((packId): Op => ({ kind: 'delete', packId })),
  );

  async function run(store: CardStore, op: Op): Promise<unknown> {
    if (op.kind === 'save') return store.saveCard(op.card);
    if (op.kind === 'load') return store.loadPack(op.packId);
    return store.deletePack(op.packId);
  }

  it('P11: memory and IndexedDB give identical results for any sequence of operations', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 1, maxLength: 40 }), async (ops) => {
        const idb = freshStore();
        const mem = createMemoryCardStore();
        for (const op of ops) {
          expect(await run(idb, op)).toEqual(await run(mem, op));
        }
      }),
      RUNS,
    );
  });
});
