/**
 * Validator for words that may be voiced by `/api/say`.
 *
 * A "say word" is 1 to 20 lowercase letters a-z, needs no change by `clean()`,
 * and is not on the kid-safety blocklist. The input is never repaired.
 * Pure; no I/O.
 *
 * Refs: VOICE-4.4, design D7, D8, D15.
 */

import { isBlocked } from '../safety/blocklist.js';
import { clean } from './word-clean.js';

/** No `m` flag: `$` matches only at the very end, so `cat\n` fails. */
export const SAY_WORD_RE = /^[a-z]{1,20}$/;

export type SayWordResult = { ok: true; word: string } | { ok: false };

export function parseSayWord(raw: unknown): SayWordResult {
  if (typeof raw !== 'string') return { ok: false };
  if (!SAY_WORD_RE.test(raw)) return { ok: false };
  if (clean([raw])[0] !== raw) return { ok: false };
  if (isBlocked(raw)) return { ok: false };
  return { ok: true, word: raw };
}
