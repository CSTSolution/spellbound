/**
 * Layer 4: validate the model output before anything leaves the server.
 *
 * The provider is not trusted to enforce the schema. This is the only place
 * where the word pattern, the per-word length and the 40-word cap are
 * enforced. Steps stop at the first failure:
 *
 *  1. `stop_reason` is checked BEFORE `content` is touched.
 *  2. Take the first text block.
 *  3. Guard check on the raw text (canary, refusal marker, keys, code).
 *  4. Parse JSON.
 *  5. Strict schema check by hand.
 *  6. Guard check again on each parsed word and on the joined words (catches
 *     a canary hidden by JSON escapes such as "\u002d").
 *  7. `finaliseWords`: clean, blocklist, cap.
 *
 * Refs: SNAP-12.1 to SNAP-12.5; design section 3.9.
 */

import { MAX_WORDS, STRICT_WORD_RE, finaliseWords } from '../../../shared/logic/word-list.js';
import { checkOutput } from './vendor.js';

/** The part of the provider response this module reads. */
export type ModelResponse = {
  stop_reason: string | null;
  content: ReadonlyArray<{ type: string; text?: string }>;
};

export type RejectReason =
  | 'stop_reason'
  | 'prompt_leak'
  | 'out_of_scope'
  | 'secret_pattern'
  | 'code_in_output'
  | 'not_json'
  | 'schema'
  | 'canary_in_word';

export type Verdict = { ok: true; words: string[] } | { ok: false; reason: RejectReason; strike: boolean };

function reject(reason: RejectReason, strike: boolean): Verdict {
  return { ok: false, reason, strike };
}

/** Map a guard reason to a verdict. Unknown reasons fail closed without a strike. */
function fromGuard(reason: string, inWord: boolean): Verdict {
  switch (reason) {
    case 'prompt_leak':
      return reject(inWord ? 'canary_in_word' : 'prompt_leak', true);
    case 'out_of_scope':
      return reject('out_of_scope', true);
    case 'secret_pattern':
      return reject('secret_pattern', true);
    case 'code_in_output':
      return reject('code_in_output', true);
    default:
      return reject('schema', false);
  }
}

function firstText(content: unknown): string | null {
  if (!Array.isArray(content)) return null;
  for (const block of content as unknown[]) {
    if (typeof block !== 'object' || block === null) continue;
    const record = block as Record<string, unknown>;
    if (record['type'] === 'text' && typeof record['text'] === 'string') return record['text'];
  }
  return null;
}

/** Strict shape: exactly `{ words: string[] }`, at most 40 items, each matching the word pattern. */
function strictWords(value: unknown): string[] | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== 'words') return null;
  const words = (value as Record<string, unknown>)['words'];
  if (!Array.isArray(words) || words.length > MAX_WORDS) return null;
  const out: string[] = [];
  for (const item of words as unknown[]) {
    if (typeof item !== 'string' || !STRICT_WORD_RE.test(item)) return null;
    out.push(item);
  }
  return out;
}

export function validateModelOutput(resp: ModelResponse, canary: string): Verdict {
  // 1. stop_reason first; content is not read for anything but end_turn.
  const stop = resp.stop_reason;
  if (stop !== 'end_turn') return reject('stop_reason', stop === 'refusal');

  // 2. first text block
  const text = firstText(resp.content);
  if (text === null) return reject('not_json', false);

  // 3. guard check on the raw text
  const raw = checkOutput(text, canary);
  if (!raw[0]) return fromGuard(raw[1], false);

  // 4. parse
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return reject('not_json', false);
  }

  // 5. strict schema (the only place pattern, length and count are enforced)
  const words = strictWords(parsed);
  if (words === null) return reject('schema', false);

  // 6. guard check on each parsed word and on the words joined together
  for (const candidate of [...words, words.join(''), words.join(' ')]) {
    const check = checkOutput(candidate, canary);
    if (!check[0]) return fromGuard(check[1], true);
  }

  // 7. clean, blocklist, cap
  return { ok: true, words: finaliseWords(words) };
}
