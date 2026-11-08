/**
 * Word-list finalising for Spellbound.
 *
 * Turns an untrusted list of strings (model output, review input) into the
 * final list: cleaned, free of blocklisted words, and capped.
 * Pure function; no I/O, no side effects, no DOM references.
 *
 * Refs: SNAP-12.4.
 */

import { isBlocked } from '../safety/blocklist.js';
import { clean } from './word-clean.js';

/** Maximum number of words in one list. */
export const MAX_WORDS = 40;

/** Strict shape of a single word accepted from the model (layer 4). */
export const STRICT_WORD_RE = /^[a-z][a-z'-]{0,19}$/;

/**
 * clean() -> drop blocklisted words -> keep at most MAX_WORDS.
 * The result is a subsequence of clean(raw) and is idempotent.
 */
export function finaliseWords(raw: string[]): string[] {
  return clean(raw)
    .filter((w) => !isBlocked(w))
    .slice(0, MAX_WORDS);
}
