/**
 * packs.ts — Re-exports built-in word packs for the web frontend.
 *
 * The canonical pack data lives in shared/packs/built-in.ts so that:
 *   - The server can reference pack metadata without importing web/ code.
 *   - Tests in shared/ can validate packs without a DOM environment.
 *
 * This file is the single import point for all frontend code that needs packs.
 *
 * Refs: REQ-10.1, REQ-10.2, REQ-10.3, REQ-10.4.
 */

export { BUILT_IN_PACKS, packWordAudioUrl } from '../../../shared/packs/built-in.js';
export type { WordPack } from '../../../shared/types/index.js';
