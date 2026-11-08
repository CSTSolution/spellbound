/**
 * Tests for custom-packs.ts. Property: P-STO-2. No real storage.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { isCleanWord } from '../../../shared/logic/word-clean.js';
import { createSafeStorage, type StorageBackend } from './safe-storage.js';
import {
  CUSTOM_ID_RE,
  MAX_PACKS,
  STORAGE_KEY,
  buildCustomPack,
  createCustomPackStore,
  customEntry,
  deletePack,
  parseStoredPacks,
  savePack,
  serialisePacks,
} from './custom-packs.js';
import type { WordPack } from '../../../shared/types/index.js';

const rng = (): (() => number) => {
  let i = 0;
  return () => {
    i = (i + 7) % 16;
    return i / 16;
  };
};

function pack(n: number): WordPack {
  const p = buildCustomPack(`List ${n}`, ['cat'], () => (n % 16) / 16);
  if (p === null) throw new Error('fixture');
  return { ...p, id: `custom-${n.toString(16).padStart(12, '0')}` };
}

describe('buildCustomPack', () => {
  it('makes an id of custom- + 12 lowercase hex, ages 6-10, no audioUrl, kind custom', () => {
    const p = buildCustomPack('My list', ['cat', 'dog'], rng());
    expect(p).not.toBeNull();
    expect(p?.id).toMatch(CUSTOM_ID_RE);
    expect(p?.ageRange).toEqual({ min: 6, max: 10 });
    expect(p?.kind).toBe('custom');
    for (const e of p?.words ?? []) expect(e).not.toHaveProperty('audioUrl');
  });

  it('id stays valid even for a bad random source', () => {
    for (const r of [() => 1, () => -5, () => Number.NaN, () => 0.9999999]) {
      expect(buildCustomPack('x', ['cat'], r)?.id).toMatch(CUSTOM_ID_RE);
    }
  });

  it('title must be 1 to 30 characters after trimming', () => {
    expect(buildCustomPack('', ['cat'], rng())).toBeNull();
    expect(buildCustomPack('   ', ['cat'], rng())).toBeNull();
    expect(buildCustomPack('a'.repeat(31), ['cat'], rng())).toBeNull();
    expect(buildCustomPack('a'.repeat(30), ['cat'], rng())?.title).toBe('a'.repeat(30));
    expect(buildCustomPack('  Week  3 ', ['cat'], rng())?.title).toBe('Week 3');
  });

  it('drops unclean and duplicate words, caps at 40, refuses an empty list', () => {
    expect(buildCustomPack('t', [], rng())).toBeNull();
    expect(buildCustomPack('t', ['<b>', 'Cat'], rng())).toBeNull();
    const many = Array.from({ length: 60 }, (_, i) => `w${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`);
    const p = buildCustomPack('t', [...many, 'cat', 'cat'], rng());
    expect(p?.words.length).toBeLessThanOrEqual(40);
    expect(new Set(p?.words.map((e) => e.word)).size).toBe(p?.words.length);
  });

  it("a word with ' or - also accepts its letters-only form (SNAP-6.4)", () => {
    expect(customEntry("don't")).toEqual({ word: "don't", alternatives: ['dont'] });
    expect(customEntry('x-ray')).toEqual({ word: 'x-ray', alternatives: ['xray'] });
    expect(customEntry('cat')).toEqual({ word: 'cat' });
  });
});

describe('savePack / deletePack', () => {
  it('refuses the 21st pack', () => {
    let packs: WordPack[] = [];
    for (let i = 0; i < MAX_PACKS; i += 1) {
      const r = savePack(packs, pack(i));
      expect(r.status).toBe('ok');
      packs = r.packs;
    }
    const r = savePack(packs, pack(99));
    expect(r.status).toBe('limit');
    expect(r.packs).toHaveLength(MAX_PACKS);
  });

  it('delete removes only that id', () => {
    const packs = [pack(1), pack(2)];
    expect(deletePack(packs, pack(1).id).map((p) => p.id)).toEqual([pack(2).id]);
    expect(deletePack(packs, 'level-1')).toHaveLength(2);
  });
});

describe('parseStoredPacks', () => {
  it('round-trips what we write', () => {
    const packs = [pack(1), { ...pack(2), words: [customEntry("don't")] }];
    expect(parseStoredPacks(serialisePacks(packs))).toEqual(packs);
  });

  it('a corrupted store gives an empty list and never throws', () => {
    for (const raw of [null, '', '{', 'null', '42', '{"id":1}', '[null,1,"x"]', '[{"id":"custom-zz"}]']) {
      expect(parseStoredPacks(raw)).toEqual([]);
    }
  });

  it('drops bad words, ignores stored audioUrl/alternatives, drops duplicate ids', () => {
    const raw = JSON.stringify([
      {
        id: 'custom-0123456789ab',
        title: 'Ok',
        words: [{ word: 'cat', audioUrl: 'https://evil.example/x.mp3', alternatives: ['dog'] }, { word: '<img>' }, { word: 'Cat' }, 7],
      },
      { id: 'custom-0123456789ab', title: 'Dup', words: [{ word: 'dog' }] },
      { id: 'level-1', title: 'Fake', words: [{ word: 'dog' }] },
    ]);
    expect(parseStoredPacks(raw)).toEqual([
      { id: 'custom-0123456789ab', title: 'Ok', ageRange: { min: 6, max: 10 }, words: [{ word: 'cat' }], kind: 'custom' },
    ]);
  });

  it('P-STO-2: for any string, never throws and every pack satisfies the limits', () => {
    const wordish = fc.oneof(fc.string(), fc.stringMatching(/^[a-z'-]{1,8}$/));
    const packish = fc.record({
      id: fc.oneof(fc.string(), fc.stringMatching(/^custom-[0-9a-f]{12}$/)),
      title: fc.string({ maxLength: 40 }),
      words: fc.array(fc.oneof(fc.record({ word: wordish }), fc.anything()), { maxLength: 60 }),
    });
    const raws = fc.oneof(
      fc.string(),
      fc.array(fc.oneof(packish, fc.anything()), { maxLength: 30 }).map((v) => JSON.stringify(v)),
      fc.array(packish, { maxLength: 30 }).map((v) => JSON.stringify(v).slice(0, 50)),
      fc.jsonValue().map((v) => JSON.stringify(v)),
    );
    fc.assert(
      fc.property(raws, (raw) => {
        const packs = parseStoredPacks(raw);
        expect(packs.length).toBeLessThanOrEqual(20);
        expect(new Set(packs.map((p) => p.id)).size).toBe(packs.length);
        for (const p of packs) {
          expect(p.id).toMatch(CUSTOM_ID_RE);
          expect(p.title.length).toBeGreaterThanOrEqual(1);
          expect(p.title.length).toBeLessThanOrEqual(30);
          expect(p.words.length).toBeGreaterThanOrEqual(1);
          expect(p.words.length).toBeLessThanOrEqual(40);
          expect(p.kind).toBe('custom');
          for (const e of p.words) {
            expect(isCleanWord(e.word)).toBe(true);
            expect(e.audioUrl).toBeUndefined();
          }
        }
      }),
    );
  });

  it('a huge string is refused without parsing', () => {
    expect(parseStoredPacks(`[${'1,'.repeat(200_000)}1]`)).toEqual([]);
  });
});

describe('createCustomPackStore', () => {
  function backend(fail: boolean): StorageBackend & { data: Map<string, string> } {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => {
        if (fail) throw new DOMException('full', 'QuotaExceededError');
        data.set(k, v);
      },
      removeItem: (k) => {
        data.delete(k);
      },
    };
  }

  it('saves to storage and loads it back in a new store', () => {
    const b = backend(false);
    const store = createCustomPackStore(createSafeStorage(b));
    expect(store.save(pack(1))).toBe('saved');
    expect(b.data.has(STORAGE_KEY)).toBe(true);
    expect(createCustomPackStore(createSafeStorage(b)).list()).toEqual([pack(1)]);
  });

  it('a write failure keeps the pack in memory and says memory_only', () => {
    const store = createCustomPackStore(createSafeStorage(backend(true)));
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    expect(store.save(pack(1))).toBe('memory_only');
    expect(store.list()).toEqual([pack(1)]);
    expect(calls).toBe(1);
  });

  it('refuses at the limit and deletes', () => {
    const store = createCustomPackStore(createSafeStorage(null));
    for (let i = 0; i < MAX_PACKS; i += 1) store.save(pack(i));
    expect(store.save(pack(99))).toBe('limit');
    store.remove(pack(0).id);
    expect(store.list()).toHaveLength(MAX_PACKS - 1);
  });
});
