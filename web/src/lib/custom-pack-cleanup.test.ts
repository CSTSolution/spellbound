/**
 * Tests for web/src/lib/custom-pack-cleanup.ts and card-store-default.ts.
 * No IndexedDB: the pack store is a fake and the card store gets no factory.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withCardCleanup } from './custom-pack-cleanup.js';
import { createCustomPackStore, buildCustomPack, type CustomPackStore } from './custom-packs.js';
import { createDefaultCardStore } from './card-store-default.js';
import type { SafeStorage } from './safe-storage.js';
import type { SrsCard } from '../../../shared/types/index.js';

function fakePackStore(): CustomPackStore & { removed: string[] } {
  const removed: string[] = [];
  return {
    removed,
    list: () => [],
    save: () => 'saved',
    remove(id) {
      removed.push(id);
      return true;
    },
    subscribe: () => () => undefined,
  };
}

describe('withCardCleanup', () => {
  it('remove deletes the pack from the store and then its cards, and returns the store result', () => {
    const inner = fakePackStore();
    const order: string[] = [];
    const cleaner = { deletePack: vi.fn((id: string) => void order.push(`cards:${id}`)) };
    const wrapped = withCardCleanup(
      { ...inner, remove: (id) => { order.push(`pack:${id}`); return inner.remove(id); } },
      cleaner,
    );
    expect(wrapped.remove('custom-0123456789ab')).toBe(true);
    expect(order).toEqual(['pack:custom-0123456789ab', 'cards:custom-0123456789ab']);
    expect(cleaner.deletePack).toHaveBeenCalledWith('custom-0123456789ab');
  });

  it('returns false from the pack store unchanged (memory only) and still cleans the cards', () => {
    const inner: CustomPackStore = { ...fakePackStore(), remove: () => false };
    const cleaner = { deletePack: vi.fn() };
    expect(withCardCleanup(inner, cleaner).remove('x')).toBe(false);
    expect(cleaner.deletePack).toHaveBeenCalledWith('x');
  });

  it('a cleaner that throws does not break remove', () => {
    const inner = fakePackStore();
    const wrapped = withCardCleanup(inner, {
      deletePack: () => {
        throw new Error('boom');
      },
    });
    expect(() => wrapped.remove('x')).not.toThrow();
    expect(inner.removed).toEqual(['x']);
  });

  it('list, save and subscribe pass through', () => {
    const memory = new Map<string, string>();
    const storage: SafeStorage = {
      read: (k) => memory.get(k) ?? null,
      write: (k, v) => {
        memory.set(k, v);
        return true;
      },
      remove: (k) => {
        memory.delete(k);
        return true;
      },
    } as SafeStorage;
    const real = createCustomPackStore(storage);
    const cleaner = { deletePack: vi.fn() };
    const wrapped = withCardCleanup(real, cleaner);
    const seen: number[] = [];
    const unsub = wrapped.subscribe(() => seen.push(wrapped.list().length));

    const pack = buildCustomPack('Week 1', ['cat', 'dog'], () => 0.1);
    if (pack === null) throw new Error('pack expected');
    expect(wrapped.save(pack)).toBe('saved');
    expect(wrapped.list().map((p) => p.id)).toEqual([pack.id]);
    wrapped.remove(pack.id);
    expect(wrapped.list()).toEqual([]);
    expect(cleaner.deletePack).toHaveBeenCalledWith(pack.id);
    expect(seen).toEqual([1, 0]);
    unsub();
  });
});

describe('createDefaultCardStore (no IndexedDB)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const card: SrsCard = {
    packId: 'p',
    word: 'cat',
    intervalDays: 1,
    easeFactor: 2.5,
    dueAt: 1000,
    streak: 1,
  };

  it('works as a memory store when there is no factory', async () => {
    const store = createDefaultCardStore(() => undefined);
    await store.saveCard(card);
    expect(await store.loadPack('p')).toEqual([card]);
    await store.deletePack('p');
    expect(await store.loadPack('p')).toEqual([]);
  });

  it('works as a memory store when reading the factory throws', async () => {
    const store = createDefaultCardStore(() => {
      throw new Error('private mode');
    });
    await store.saveCard(card);
    expect(await store.loadPack('p')).toEqual([card]);
  });

  it('switches to memory when the factory fails to open', async () => {
    const broken = {
      open: () => {
        throw new Error('blocked');
      },
    } as unknown as IDBFactory;
    const store = createDefaultCardStore(() => broken);
    await store.saveCard(card);
    expect(await store.loadPack('p')).toEqual([card]);
  });
});
