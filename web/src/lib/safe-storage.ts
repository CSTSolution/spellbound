/**
 * safe-storage.ts — storage wrapper that never throws.
 *
 * Every backend call is inside try/catch (private mode, quota, disabled
 * storage, a throwing getter). When a write or remove fails, the value is
 * kept in an in-memory map, so reads in the same session return the last
 * value written, and `write()` returns `false` so the UI can say so.
 *
 * Refs: SNAP-3.2, SNAP-6.5, SNAP-6.6; design section 4.2. Property: P-STO-1.
 */

export type StorageBackend = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type SafeStorage = {
  /** Last value written in this session, else the stored value, else null. */
  read(key: string): string | null;
  /** Returns true only if the backend stored the value. Never throws. */
  write(key: string, value: string): boolean;
  /** Returns true only if the backend removed the value. Never throws. */
  remove(key: string): boolean;
};

/** `globalThis.localStorage`, or null if it is missing or access throws. */
export function defaultStorageBackend(): StorageBackend | null {
  try {
    const ls: unknown = (globalThis as { localStorage?: unknown }).localStorage;
    if (typeof ls !== 'object' || ls === null) return null;
    return ls as StorageBackend;
  } catch {
    return null;
  }
}

export function createSafeStorage(backend: StorageBackend | null): SafeStorage {
  /**
   * Values whose last write or remove did not reach the backend.
   * `null` marks a removed key. Memory wins over the backend for these keys.
   */
  const memory = new Map<string, string | null>();

  function read(key: string): string | null {
    if (memory.has(key)) return memory.get(key) ?? null;
    if (backend === null) return null;
    try {
      const v: unknown = backend.getItem(key);
      return typeof v === 'string' ? v : null;
    } catch {
      return null;
    }
  }

  function write(key: string, value: string): boolean {
    if (backend !== null) {
      try {
        backend.setItem(key, value);
        memory.delete(key);
        return true;
      } catch {
        // fall through to the memory copy
      }
    }
    memory.set(key, value);
    return false;
  }

  function remove(key: string): boolean {
    if (backend !== null) {
      try {
        backend.removeItem(key);
        memory.delete(key);
        return true;
      } catch {
        // fall through
      }
    }
    memory.set(key, null);
    return false;
  }

  return { read, write, remove };
}
