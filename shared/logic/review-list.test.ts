/**
 * Tests for shared/logic/review-list.ts
 * Properties: P-REV-1, P-REV-2.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { addWord, editWord, removeWord } from './review-list.js';
import { isCleanWord } from './word-clean.js';
import { MAX_WORDS } from './word-list.js';

type Op =
  | { kind: 'add'; raw: string }
  | { kind: 'edit'; index: number; raw: string }
  | { kind: 'remove'; index: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.record({ kind: fc.constant('add' as const), raw: fc.string({ maxLength: 30 }) }),
  fc.record({
    kind: fc.constant('edit' as const),
    index: fc.integer({ min: -3, max: 50 }),
    raw: fc.string({ maxLength: 30 }),
  }),
  fc.record({ kind: fc.constant('remove' as const), index: fc.integer({ min: -3, max: 50 }) }),
);

function apply(list: string[], op: Op) {
  switch (op.kind) {
    case 'add':
      return addWord(list, op.raw);
    case 'edit':
      return editWord(list, op.index, op.raw);
    case 'remove':
      return removeWord(list, op.index);
  }
}

describe('review-list — properties', () => {
  it('P-REV-1: list stays unique, lowercase, clean and at most 40; nothing throws', () => {
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 120 }), (ops) => {
        let list: string[] = [];
        for (const op of ops) {
          list = apply(list, op).list;
          expect(list.length).toBeLessThanOrEqual(MAX_WORDS);
          expect(new Set(list).size).toBe(list.length);
          for (const w of list) {
            expect(isCleanWord(w)).toBe(true);
            expect(w).toBe(w.toLowerCase());
          }
        }
      }),
    );
  });

  it('P-REV-2: a rejected operation returns a list equal to the input', () => {
    fc.assert(
      fc.property(fc.array(opArb, { maxLength: 120 }), (ops) => {
        let list: string[] = [];
        for (const op of ops) {
          const before = list.slice();
          const res = apply(list, op);
          if (res.status !== 'ok') expect(res.list).toEqual(before);
          list = res.list;
        }
      }),
    );
  });
});

describe('addWord', () => {
  it('adds a cleaned word', () => {
    expect(addWord(['cat'], '  Dog! ')).toEqual({ list: ['cat', 'dog'], status: 'ok' });
  });
  it('rejects empty after cleaning', () => {
    expect(addWord(['cat'], '123 !!')).toEqual({ list: ['cat'], status: 'empty' });
  });
  it('rejects a duplicate', () => {
    expect(addWord(['cat'], 'CAT').status).toBe('duplicate');
  });
  it('rejects when full', () => {
    const full = Array.from({ length: MAX_WORDS }, (_, i) => `w${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`);
    expect(new Set(full).size).toBe(MAX_WORDS);
    expect(addWord(full, 'zebra').status).toBe('full');
  });
});

describe('editWord', () => {
  it('edits a word', () => {
    expect(editWord(['cat', 'dog'], 1, 'Bird')).toEqual({ list: ['cat', 'bird'], status: 'ok' });
  });
  it('allows keeping the same value', () => {
    expect(editWord(['cat'], 0, 'CAT').status).toBe('ok');
  });
  it('rejects an edit that duplicates another row', () => {
    expect(editWord(['cat', 'dog'], 1, 'cat').status).toBe('duplicate');
  });
  it('rejects empty and keeps the previous value', () => {
    expect(editWord(['cat'], 0, '???')).toEqual({ list: ['cat'], status: 'empty' });
  });
  it('rejects a bad index', () => {
    expect(editWord(['cat'], 1, 'dog').status).toBe('out_of_range');
    expect(editWord(['cat'], -1, 'dog').status).toBe('out_of_range');
    expect(editWord(['cat'], 0.5, 'dog').status).toBe('out_of_range');
  });
});

describe('removeWord', () => {
  it('removes a word', () => {
    expect(removeWord(['cat', 'dog'], 0)).toEqual({ list: ['dog'], status: 'ok' });
  });
  it('rejects a bad index', () => {
    expect(removeWord(['cat'], 5).status).toBe('out_of_range');
    expect(removeWord([], 0).status).toBe('out_of_range');
  });
});
