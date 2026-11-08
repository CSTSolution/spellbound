/**
 * Wraps the custom pack store so that removing a pack also deletes the
 * practice cards of that pack (PRAC-6.4). Everything else passes through
 * unchanged: the pack store does what it did before.
 */

import type { CustomPackStore } from './custom-packs.js';

export type CardCleaner = {
  deletePack(packId: string): void;
};

export function withCardCleanup(packs: CustomPackStore, cleaner: CardCleaner): CustomPackStore {
  return {
    list: () => packs.list(),
    save: (pack) => packs.save(pack),
    remove(id) {
      const reached = packs.remove(id);
      try {
        cleaner.deletePack(id);
      } catch {
        // Cleaning up cards must never break removing a list.
      }
      return reached;
    },
    subscribe: (listener) => packs.subscribe(listener),
  };
}
