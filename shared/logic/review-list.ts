/**
 * Pure list operations for the review screen.
 *
 * Every operation returns `{ list, status }`. A rejected change returns the
 * input list unchanged (same reference). Every list returned for `ok` has
 * unique, lowercase, clean words and at most MAX_WORDS items.
 * Pure functions; no I/O, no DOM references.
 *
 * Refs: SNAP-5.2, SNAP-5.3, SNAP-5.4.
 */

import { MAX_WORDS } from './word-list.js';
import { clean, isCleanWord } from './word-clean.js';

export type ReviewStatus = 'ok' | 'empty' | 'duplicate' | 'full' | 'out_of_range';

export type ReviewResult = { list: string[]; status: ReviewStatus };

/** Normalise one raw string with clean(). Returns null if nothing valid remains. */
function normaliseOne(raw: string): string | null {
  const [first] = clean([raw]);
  return first !== undefined && isCleanWord(first) ? first : null;
}

function validIndex(list: string[], index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < list.length;
}

/** Add a word at the end. */
export function addWord(list: string[], raw: string): ReviewResult {
  const word = normaliseOne(raw);
  if (word === null) return { list, status: 'empty' };
  if (list.includes(word)) return { list, status: 'duplicate' };
  if (list.length >= MAX_WORDS) return { list, status: 'full' };
  return { list: [...list, word], status: 'ok' };
}

/** Replace the word at `index`. Keeping the same value is allowed. */
export function editWord(list: string[], index: number, raw: string): ReviewResult {
  if (!validIndex(list, index)) return { list, status: 'out_of_range' };
  const word = normaliseOne(raw);
  if (word === null) return { list, status: 'empty' };
  const clash = list.findIndex((w, i) => i !== index && w === word);
  if (clash !== -1) return { list, status: 'duplicate' };
  const next = list.slice();
  next[index] = word;
  return { list: next, status: 'ok' };
}

/** Remove the word at `index`. */
export function removeWord(list: string[], index: number): ReviewResult {
  if (!validIndex(list, index)) return { list, status: 'out_of_range' };
  return { list: list.filter((_, i) => i !== index), status: 'ok' };
}
