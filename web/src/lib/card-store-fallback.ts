/**
 * Fallback card store: use the primary store (IndexedDB) until its first
 * failure, then use memory for the rest of the session.
 *
 * `primary` is `null` when IndexedDB is missing; then memory is used from the start.
 */

import type { SrsCard } from '../../../shared/types/index.js';
import type { CardStore } from './card-store.js';

export function createFallbackCardStore(primary: CardStore | null, memory: CardStore): CardStore {
  let usePrimary = primary !== null;

  async function call<T>(op: (store: CardStore) => Promise<T>): Promise<T> {
    if (usePrimary && primary !== null) {
      try {
        return await op(primary);
      } catch {
        if (usePrimary) {
          usePrimary = false;
          // Fixed message: no word, no pack, no card data.
          console.debug('Card store: switched to memory for this session');
        }
      }
    }
    return op(memory);
  }

  return {
    loadPack: (packId: string): Promise<SrsCard[]> => call((s) => s.loadPack(packId)),
    saveCard: (card: SrsCard): Promise<void> => call((s) => s.saveCard(card)),
    deletePack: (packId: string): Promise<void> => call((s) => s.deletePack(packId)),
  };
}
