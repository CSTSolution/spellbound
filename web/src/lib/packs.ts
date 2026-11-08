/**
 * packs.ts — the single import point for word packs in the frontend.
 *
 * The canonical built-in pack data lives in shared/packs/built-in.ts so that:
 *   - The server can reference pack metadata without importing web/ code.
 *   - Tests in shared/ can validate packs without a DOM environment.
 *
 * `listPacks` is the pack registry: built-in packs first, then the
 * parent's custom packs, each with `kind` set (SNAP-6.3).
 *
 * Refs: REQ-10.1 to REQ-10.4, SNAP-6.3; design 4.3 step 5, 4.4.
 */

import { BUILT_IN_PACKS } from '../../../shared/packs/built-in.js';
import type { WordPack } from '../../../shared/types/index.js';

export { BUILT_IN_PACKS, packWordAudioUrl } from '../../../shared/packs/built-in.js';
export type { WordPack } from '../../../shared/types/index.js';

/** Text marker added to custom packs in the picker (not colour alone). */
export const CUSTOM_MARKER = '(my list)';

/** Built-in packs first, then custom packs; each with its `kind`. Ids are unique. */
export function listPacks(custom: readonly WordPack[]): WordPack[] {
  const builtIn = BUILT_IN_PACKS.map((p): WordPack => ({ ...p, kind: 'built-in' }));
  const ids = new Set(builtIn.map((p) => p.id));
  const mine: WordPack[] = [];
  for (const p of custom) {
    if (ids.has(p.id)) continue;
    ids.add(p.id);
    mine.push({ ...p, kind: 'custom' });
  }
  return [...builtIn, ...mine];
}

/** The text shown for a pack in the picker. */
export function packLabel(pack: WordPack): string {
  return pack.kind === 'custom' ? `${pack.title} ${CUSTOM_MARKER}` : pack.title;
}

/** Find a pack by id, falling back to the first built-in pack. */
export function findPack(packs: readonly WordPack[], id: string): WordPack | undefined {
  return packs.find((p) => p.id === id) ?? packs[0];
}
