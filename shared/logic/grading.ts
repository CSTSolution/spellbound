/**
 * Grading module for Spellbound.
 *
 * Normalises attempt strings and compares them to a target word and its
 * accepted alternatives. Pure functions; no I/O, no side effects.
 *
 * Refs: REQ-3.1, REQ-3.2, REQ-3.3, REQ-3.4, REQ-3.5
 */

import type { GradeResult, WordEntry } from '../types/index.js';

/**
 * Normalise a string for comparison:
 * 1. Trim leading/trailing whitespace.
 * 2. Collapse any run of internal whitespace into a single space.
 * 3. Lowercase.
 *
 * Note: internal spaces are preserved as single spaces — "h e l l o" normalises
 * to "h e l l o" (not "hello") and will NOT match "hello".
 */
export function normalise(s: string): string {
  return s
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Grade an attempt against a WordEntry (word + optional alternatives).
 *
 * Returns `correct` if the normalised attempt matches the normalised canonical
 * word or any of the normalised alternatives; otherwise returns `incorrect`.
 */
export function grade(attempt: string, entry: WordEntry): GradeResult {
  const normAttempt = normalise(attempt);

  const targets = [entry.word, ...(entry.alternatives ?? [])].map(normalise);

  const isCorrect = targets.includes(normAttempt);

  return isCorrect
    ? { outcome: 'correct', normalised: normAttempt }
    : { outcome: 'incorrect', normalised: normAttempt };
}
