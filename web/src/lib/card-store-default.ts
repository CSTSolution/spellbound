/**
 * Builds the card store the app uses: IndexedDB first, then memory for the
 * rest of the session if IndexedDB is missing, blocked, slow or failing.
 *
 * Reading the `indexedDB` global can itself throw in some private modes, so
 * the lookup and the store creation both sit inside a try/catch. No error
 * ever reaches the child (PRAC-5.4).
 */

import { createFallbackCardStore } from './card-store-fallback.js';
import { createIdbCardStore } from './card-store-idb.js';
import { createMemoryCardStore, type CardStore } from './card-store.js';

function browserFactory(): IDBFactory | undefined {
  return typeof indexedDB === 'undefined' ? undefined : indexedDB;
}

/** `getFactory` is injectable so tests need no IndexedDB. */
export function createDefaultCardStore(
  getFactory: () => IDBFactory | undefined = browserFactory,
): CardStore {
  const memory = createMemoryCardStore();
  let primary: CardStore | null = null;
  try {
    const factory = getFactory();
    if (factory !== undefined && factory !== null) {
      primary = createIdbCardStore({ factory });
    }
  } catch {
    primary = null;
  }
  return createFallbackCardStore(primary, memory);
}
