/**
 * IndexedDB implementation of CardStore.
 *
 * Database `spellbound` (version 1), object store `cards`, key path
 * `['packId', 'word']`. The factory is injected so tests can pass a fresh
 * in-memory factory; production passes `indexedDB`.
 *
 * Every failure (missing API, open error, blocked, timeout, transaction error)
 * rejects with `CardStoreUnavailable`, so the fallback store can switch to memory.
 */

import type { SrsCard } from '../../../shared/types/index.js';
import { sanitiseCard, type CardStore } from './card-store.js';

export const DB_NAME = 'spellbound';
export const DB_VERSION = 1;
export const CARDS_STORE = 'cards';
const DEFAULT_OPEN_TIMEOUT_MS = 500;

export class CardStoreUnavailable extends Error {
  constructor(message = 'Card store unavailable') {
    super(message);
    this.name = 'CardStoreUnavailable';
  }
}

export type IdbCardStoreOptions = {
  factory: IDBFactory;
  /** Give up opening after this many ms. Default 500. */
  openTimeoutMs?: number;
  /** Key range constructor. Defaults to `globalThis.IDBKeyRange`; tests pass the one that matches their factory. */
  keyRange?: Pick<typeof IDBKeyRange, 'bound'>;
};

export function createIdbCardStore(opts: IdbCardStoreOptions): CardStore {
  const timeoutMs = opts.openTimeoutMs ?? DEFAULT_OPEN_TIMEOUT_MS;
  let dbPromise: Promise<IDBDatabase> | null = null;

  function openDb(): Promise<IDBDatabase> {
    return new Promise<IDBDatabase>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(fail, timeoutMs);

      function fail(): void {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new CardStoreUnavailable());
      }

      let req: IDBOpenDBRequest;
      try {
        req = opts.factory.open(DB_NAME, DB_VERSION);
      } catch {
        fail();
        return;
      }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(CARDS_STORE)) {
          db.createObjectStore(CARDS_STORE, { keyPath: ['packId', 'word'] });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        if (settled) {
          db.close(); // answered after the limit: not used
          return;
        }
        settled = true;
        clearTimeout(timer);
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = fail;
      req.onblocked = fail;
    });
  }

  function getDb(): Promise<IDBDatabase> {
    if (dbPromise === null) dbPromise = openDb();
    return dbPromise;
  }

  function packRange(packId: string): IDBKeyRange {
    const kr = opts.keyRange ?? (typeof IDBKeyRange === 'undefined' ? undefined : IDBKeyRange);
    if (kr === undefined) throw new CardStoreUnavailable('No key range');
    return kr.bound([packId, ''], [packId, '\uffff']);
  }

  /** Run one transaction; resolves with `read()` after the transaction completes. */
  async function transact<T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => () => T,
  ): Promise<T> {
    const db = await getDb();
    return new Promise<T>((resolve, reject) => {
      try {
        const tx = db.transaction(CARDS_STORE, mode);
        const read = work(tx.objectStore(CARDS_STORE));
        tx.oncomplete = () => {
          try {
            resolve(read());
          } catch {
            reject(new CardStoreUnavailable());
          }
        };
        tx.onerror = () => reject(new CardStoreUnavailable());
        tx.onabort = () => reject(new CardStoreUnavailable());
      } catch {
        reject(new CardStoreUnavailable());
      }
    });
  }

  return {
    async loadPack(packId) {
      const raw = await transact<unknown[]>('readonly', (store) => {
        const req = store.getAll(packRange(packId));
        return () => (Array.isArray(req.result) ? (req.result as unknown[]) : []);
      });
      const out: SrsCard[] = [];
      for (const r of raw) {
        const clean = sanitiseCard(r, packId);
        if (clean !== null) out.push(clean);
      }
      return out;
    },
    async saveCard(card) {
      await transact<void>('readwrite', (store) => {
        store.put({ ...card });
        return () => undefined;
      });
    },
    async deletePack(packId) {
      await transact<void>('readwrite', (store) => {
        store.delete(packRange(packId));
        return () => undefined;
      });
    },
  };
}
