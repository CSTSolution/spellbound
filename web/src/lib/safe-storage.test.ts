/**
 * Tests for safe-storage.ts. Property: P-STO-1. No real localStorage.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { createSafeStorage, type StorageBackend } from './safe-storage.js';

function mapBackend(): StorageBackend & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
  };
}

function throwingBackend(): StorageBackend {
  const boom = (): never => {
    throw new DOMException('denied', 'SecurityError');
  };
  return { getItem: boom, setItem: boom, removeItem: boom };
}

describe('createSafeStorage', () => {
  it('reads and writes through a working backend', () => {
    const b = mapBackend();
    const s = createSafeStorage(b);
    expect(s.read('k')).toBeNull();
    expect(s.write('k', 'v')).toBe(true);
    expect(b.data.get('k')).toBe('v');
    expect(s.read('k')).toBe('v');
    expect(s.remove('k')).toBe(true);
    expect(s.read('k')).toBeNull();
  });

  it('quota error: write returns false, the value is kept in memory', () => {
    const b = mapBackend();
    b.data.set('k', 'old');
    const s = createSafeStorage({
      ...b,
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    });
    expect(s.write('k', 'new')).toBe(false);
    expect(s.read('k')).toBe('new');
  });

  it('null backend: works from memory only', () => {
    const s = createSafeStorage(null);
    expect(s.read('k')).toBeNull();
    expect(s.write('k', 'v')).toBe(false);
    expect(s.read('k')).toBe('v');
    expect(s.remove('k')).toBe(false);
    expect(s.read('k')).toBeNull();
  });

  it('a throwing getter does not escape', () => {
    const backend = {} as StorageBackend;
    Object.defineProperty(backend, 'getItem', {
      get() {
        throw new Error('getter');
      },
    });
    Object.defineProperty(backend, 'setItem', {
      get() {
        throw new Error('getter');
      },
    });
    Object.defineProperty(backend, 'removeItem', {
      get() {
        throw new Error('getter');
      },
    });
    const s = createSafeStorage(backend);
    expect(() => s.read('k')).not.toThrow();
    expect(s.write('k', 'v')).toBe(false);
    expect(s.read('k')).toBe('v');
  });

  it('a backend that returns a non-string reads as null', () => {
    const s = createSafeStorage({
      getItem: () => 42 as unknown as string,
      setItem: () => undefined,
      removeItem: () => undefined,
    });
    expect(s.read('k')).toBeNull();
  });

  it('a successful write after a failed one clears the memory copy', () => {
    let fail = true;
    const b = mapBackend();
    const s = createSafeStorage({
      ...b,
      setItem: (k, v) => {
        if (fail) throw new Error('x');
        b.data.set(k, v);
      },
    });
    expect(s.write('k', 'a')).toBe(false);
    fail = false;
    expect(s.write('k', 'b')).toBe(true);
    b.data.set('k', 'from-other-tab');
    expect(s.read('k')).toBe('from-other-tab');
  });

  it('P-STO-1: with a throwing or null backend, no call throws and a read returns the last write', () => {
    type Op = { kind: 'write'; key: string; value: string } | { kind: 'read'; key: string } | { kind: 'remove'; key: string };
    const key = fc.constantFrom('a', 'b', 'c');
    const op: fc.Arbitrary<Op> = fc.oneof(
      fc.record({ kind: fc.constant('write' as const), key, value: fc.string() }),
      fc.record({ kind: fc.constant('read' as const), key }),
      fc.record({ kind: fc.constant('remove' as const), key }),
    );
    fc.assert(
      fc.property(fc.boolean(), fc.array(op, { maxLength: 40 }), (useNull, ops) => {
        const s = createSafeStorage(useNull ? null : throwingBackend());
        const model = new Map<string, string>();
        for (const o of ops) {
          if (o.kind === 'write') {
            expect(s.write(o.key, o.value)).toBe(false);
            model.set(o.key, o.value);
          } else if (o.kind === 'remove') {
            expect(s.remove(o.key)).toBe(false);
            model.delete(o.key);
          } else {
            expect(s.read(o.key)).toBe(model.get(o.key) ?? null);
          }
        }
      }),
    );
  });
});
