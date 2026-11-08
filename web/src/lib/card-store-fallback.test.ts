/**
 * Tests for web/src/lib/card-store-fallback.ts (property P12, store part).
 */

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import * as fc from 'fast-check';
import { createFallbackCardStore } from './card-store-fallback.js';
import { createMemoryCardStore, type CardStore } from './card-store.js';
import type { SrsCard } from '../../../shared/types/index.js';

function makeCard(over: Partial<SrsCard> = {}): SrsCard {
  return {
    packId: 'p1',
    word: 'cat',
    intervalDays: 1,
    easeFactor: 2.5,
    dueAt: 1000,
    streak: 1,
    ...over,
  };
}

/** A primary store that fails (reject or sync throw) on every call. */
function brokenStore(mode: 'reject' | 'throw'): { store: CardStore; calls: () => number } {
  let n = 0;
  const fail = (): never => {
    n++;
    throw new Error('broken');
  };
  const store: CardStore =
    mode === 'throw'
      ? { loadPack: fail, saveCard: fail, deletePack: fail }
      : {
          loadPack: () => Promise.reject(new Error('broken')).finally(() => void n++),
          saveCard: () => Promise.reject(new Error('broken')).finally(() => void n++),
          deletePack: () => Promise.reject(new Error('broken')).finally(() => void n++),
        };
  return { store, calls: () => n };
}

let debug: MockInstance;
beforeEach(() => {
  debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
});
afterEach(() => {
  debug.mockRestore();
});

describe('fallback card store — examples', () => {
  it('a null primary uses memory from the start, with no debug line', async () => {
    const memory = createMemoryCardStore();
    const store = createFallbackCardStore(null, memory);
    await store.saveCard(makeCard());
    expect(await store.loadPack('p1')).toEqual([makeCard()]);
    expect(await memory.loadPack('p1')).toEqual([makeCard()]);
    expect(debug).not.toHaveBeenCalled();
  });

  it('a primary that works is used and memory stays empty', async () => {
    const primary = createMemoryCardStore();
    const memory = createMemoryCardStore();
    const store = createFallbackCardStore(primary, memory);
    await store.saveCard(makeCard());
    await store.deletePack('other');
    expect(await store.loadPack('p1')).toEqual([makeCard()]);
    expect(await primary.loadPack('p1')).toHaveLength(1);
    expect(await memory.loadPack('p1')).toEqual([]);
    expect(debug).not.toHaveBeenCalled();
  });

  it('a primary that rejects on the first load: load is answered by memory, later calls skip the primary', async () => {
    const { store: primary, calls } = brokenStore('reject');
    const store = createFallbackCardStore(primary, createMemoryCardStore());
    expect(await store.loadPack('p1')).toEqual([]);
    expect(calls()).toBe(1);
    await store.saveCard(makeCard());
    expect(await store.loadPack('p1')).toEqual([makeCard()]);
    expect(calls()).toBe(1);
    expect(debug).toHaveBeenCalledTimes(1);
    expect(debug).toHaveBeenCalledWith('Card store: switched to memory for this session');
  });

  it('a primary that rejects on the first save: the save is repeated on memory', async () => {
    const { store: primary } = brokenStore('reject');
    const store = createFallbackCardStore(primary, createMemoryCardStore());
    await expect(store.saveCard(makeCard())).resolves.toBeUndefined();
    expect(await store.loadPack('p1')).toEqual([makeCard()]);
  });

  it('a primary that rejects on delete: the delete is repeated on memory', async () => {
    const { store: primary } = brokenStore('reject');
    const memory = createMemoryCardStore();
    await memory.saveCard(makeCard());
    const store = createFallbackCardStore(primary, memory);
    await expect(store.deletePack('p1')).resolves.toBeUndefined();
    expect(await store.loadPack('p1')).toEqual([]);
  });

  it('a primary that throws synchronously also switches', async () => {
    const { store: primary } = brokenStore('throw');
    const store = createFallbackCardStore(primary, createMemoryCardStore());
    await expect(store.saveCard(makeCard())).resolves.toBeUndefined();
    expect(await store.loadPack('p1')).toEqual([makeCard()]);
  });

  it('a primary that fails after working once switches from then on', async () => {
    let healthy = true;
    const inner = createMemoryCardStore();
    const primary: CardStore = {
      loadPack: (p) => (healthy ? inner.loadPack(p) : Promise.reject(new Error('gone'))),
      saveCard: (c) => (healthy ? inner.saveCard(c) : Promise.reject(new Error('gone'))),
      deletePack: (p) => (healthy ? inner.deletePack(p) : Promise.reject(new Error('gone'))),
    };
    const store = createFallbackCardStore(primary, createMemoryCardStore());
    await store.saveCard(makeCard());
    healthy = false;
    expect(await store.loadPack('p1')).toEqual([]);
    healthy = true; // does not matter any more
    expect(await store.loadPack('p1')).toEqual([]);
  });
});

describe('fallback card store — property P12 (store part)', () => {
  type Op =
    | { kind: 'save'; card: SrsCard }
    | { kind: 'load'; packId: string }
    | { kind: 'delete'; packId: string };

  const cardArb = fc.record({
    packId: fc.constantFrom('p1', 'p2'),
    word: fc.constantFrom('a', 'b', 'c'),
    intervalDays: fc.integer({ min: 0, max: 50 }),
    easeFactor: fc.double({ min: 1.3, max: 2.5, noNaN: true, noDefaultInfinity: true }),
    dueAt: fc.integer({ min: 0, max: 1_000_000 }),
    streak: fc.integer({ min: 0, max: 20 }),
  });
  const opArb: fc.Arbitrary<Op> = fc.oneof(
    cardArb.map((card): Op => ({ kind: 'save', card })),
    fc.constantFrom('p1', 'p2').map((packId): Op => ({ kind: 'load', packId })),
    fc.constantFrom('p1', 'p2').map((packId): Op => ({ kind: 'delete', packId })),
  );

  async function run(store: CardStore, op: Op): Promise<unknown> {
    if (op.kind === 'save') return store.saveCard(op.card);
    if (op.kind === 'load') return store.loadPack(op.packId);
    return store.deletePack(op.packId);
  }

  it('a primary that fails on its first call gives the same results as a plain memory store', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(opArb, { minLength: 1, maxLength: 30 }),
        fc.constantFrom('reject' as const, 'throw' as const),
        async (ops, mode) => {
          const plain = createMemoryCardStore();
          const store = createFallbackCardStore(brokenStore(mode).store, createMemoryCardStore());
          for (const op of ops) {
            expect(await run(store, op)).toEqual(await run(plain, op));
          }
        },
      ),
    );
  });
});
