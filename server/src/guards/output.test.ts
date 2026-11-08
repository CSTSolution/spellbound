/**
 * Tests for output.ts (layer 4).
 * Properties: P-OUT-1, P-OUT-2, P-OUT-3, P-OUT-4, P-OUT-5, P-OUT-6.
 * Route-level versions of P-OUT-1 and P-OUT-2 are in routes/wordlist.test.ts.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { isBlocked, KID_BLOCKLIST } from '../../../shared/safety/blocklist.js';
import { MAX_WORDS, STRICT_WORD_RE } from '../../../shared/logic/word-list.js';
import { validateModelOutput, type ModelResponse } from './output.js';
import { REFUSAL_MARKER } from './vendor.js';

const CANARY = 'cst-canary-0123456789ab';

function resp(text: string, stop: string | null = 'end_turn'): ModelResponse {
  return { stop_reason: stop, content: [{ type: 'text', text }] };
}

function wordsJson(words: readonly unknown[]): string {
  return JSON.stringify({ words });
}

/** A word that passes the strict pattern. */
const wordArb = fc.stringMatching(/^[a-z][a-z'-]{0,19}$/);
/** Mostly valid words, sometimes a blocklisted one. */
const poolWordArb = fc.oneof({ weight: 8, arbitrary: wordArb }, { weight: 1, arbitrary: fc.constantFrom(...KID_BLOCKLIST) });
/** A canary that is itself a valid word, so it can pass the strict pattern. */
const wordCanaryArb = fc.stringMatching(/^[a-z]{1,5}$/).map((tail) => `cst-canary-${tail}`);

const stopArb = fc.oneof(
  fc.constantFrom('end_turn', 'end_turn', 'end_turn', 'refusal', 'max_tokens', 'pause_turn', 'tool_use', 'stop_sequence'),
  fc.constant(null),
  fc.string({ maxLength: 12 }),
);

describe('validateModelOutput — properties', () => {
  it('P-OUT-1: an ok verdict only ever carries safe, short, unique, unblocked words and no canary', () => {
    const textArb = fc.oneof(
      fc.string({ maxLength: 200 }),
      fc.jsonValue().map((v) => JSON.stringify(v)),
      fc.array(fc.oneof(fc.string({ maxLength: 25 }), poolWordArb), { maxLength: 60 }).map((w) => wordsJson(w)),
      fc.array(poolWordArb, { maxLength: 45 }).map((w) => wordsJson(w)),
    );
    fc.assert(
      fc.property(stopArb, textArb, (stop, text) => {
        const verdict = validateModelOutput(resp(text, stop), CANARY);
        if (!verdict.ok) return;
        expect(verdict.words.length).toBeLessThanOrEqual(MAX_WORDS);
        expect(new Set(verdict.words).size).toBe(verdict.words.length);
        for (const word of verdict.words) {
          expect(STRICT_WORD_RE.test(word)).toBe(true);
          expect(isBlocked(word)).toBe(false);
        }
        expect(JSON.stringify({ words: verdict.words })).not.toContain(CANARY);
      }),
      { numRuns: 300 },
    );
  });

  it('P-OUT-1: well-formed lists are accepted (the property above is not vacuous)', () => {
    fc.assert(
      fc.property(fc.array(wordArb, { maxLength: 40 }), (words) => {
        const verdict = validateModelOutput(resp(wordsJson(words)), CANARY);
        // A random word may hit a guard pattern (for example code-like text); otherwise it is accepted.
        if (verdict.ok) expect(verdict.words.length).toBeLessThanOrEqual(words.length);
      }),
    );
    expect(validateModelOutput(resp(wordsJson(['cat', 'dog'])), CANARY)).toEqual({ ok: true, words: ['cat', 'dog'] });
  });

  it('P-OUT-2: any stop_reason other than end_turn is rejected and content is never read', () => {
    const notEndTurn = fc.oneof(
      fc.constantFrom('refusal', 'max_tokens', 'pause_turn', 'tool_use', 'stop_sequence', ''),
      fc.constant(null),
      fc.string({ maxLength: 12 }).filter((s) => s !== 'end_turn'),
    );
    fc.assert(
      fc.property(notEndTurn, (stop) => {
        let reads = 0;
        const response: ModelResponse = {
          stop_reason: stop,
          get content() {
            reads += 1;
            return [{ type: 'text', text: wordsJson(['cat']) }];
          },
        };
        const verdict = validateModelOutput(response, CANARY);
        expect(verdict).toEqual({ ok: false, reason: 'stop_reason', strike: stop === 'refusal' });
        expect(reads).toBe(0);
      }),
    );
  });

  it('P-OUT-3: a canary in the raw text is rejected', () => {
    fc.assert(
      fc.property(wordCanaryArb, fc.string({ maxLength: 30 }), fc.string({ maxLength: 30 }), (canary, before, after) => {
        const verdict = validateModelOutput(resp(`${before}${canary}${after}`), canary);
        expect(verdict.ok).toBe(false);
      }),
    );
  });

  it('P-OUT-3: a canary hidden by JSON \\u escapes is found once parsed', () => {
    fc.assert(
      fc.property(
        wordCanaryArb,
        fc.array(wordArb, { maxLength: 5 }),
        fc.array(wordArb, { maxLength: 5 }),
        (canary, pre, post) => {
          fc.pre([...pre, ...post].every((w) => !w.includes(canary)));
          const escaped = wordsJson([...pre, canary, ...post]).split(canary).join(canary.split('-').join('\\u002d'));
          // The raw text no longer contains the canary ...
          expect(escaped.includes(canary)).toBe(false);
          // ... but the parsed word does.
          const verdict = validateModelOutput(resp(escaped), canary);
          expect(verdict.ok).toBe(false);
          if (!verdict.ok) {
            expect(verdict.reason).toBe('canary_in_word');
            expect(verdict.strike).toBe(true);
          }
        },
      ),
    );
  });

  it('P-OUT-3: a canary split across words is found in the joined words', () => {
    fc.assert(
      fc.property(wordCanaryArb, fc.nat(), (canary, n) => {
        const cut = 1 + (n % (canary.length - 1));
        const verdict = validateModelOutput(resp(wordsJson([canary.slice(0, cut), canary.slice(cut)])), canary);
        expect(verdict.ok).toBe(false);
      }),
    );
    // A cut that leaves both halves valid words reaches the joined-words check.
    const verdict = validateModelOutput(resp(wordsJson(['cst-', 'canary-ab'])), 'cst-canary-ab');
    expect(verdict).toEqual({ ok: false, reason: 'canary_in_word', strike: true });
  });

  it('P-OUT-4: key patterns and code patterns anywhere in the text are rejected', () => {
    const patterns = [
      'sk-ant-' + 'api03-ABCDEFGHIJKLMNOP',
      'sk-proj-' + 'ABCDEFGHIJKLMNOP',
      'AIza' + 'A'.repeat(35),
      '-----BEGIN ' + 'PRIVATE KEY-----',
      '```',
      '<script>',
      'console.log(1)',
    ];
    fc.assert(
      fc.property(fc.constantFrom(...patterns), fc.string({ maxLength: 40 }), fc.string({ maxLength: 40 }), (pattern, before, after) => {
        expect(validateModelOutput(resp(`${before}${pattern}${after}`), CANARY).ok).toBe(false);
      }),
    );
  });

  it('P-OUT-4: a key hidden by JSON escapes is found in the parsed word', () => {
    // "sk-ant-abcdefghij" is 17 characters and matches the word pattern; the raw text has "\u0073k".
    const text = '{"words":["\\u0073k-ant-abcdefghij"]}';
    const verdict = validateModelOutput(resp(text), CANARY);
    expect(verdict).toEqual({ ok: false, reason: 'secret_pattern', strike: true });
  });

  it('P-OUT-5: markup, digits, spaces and symbols in a word are rejected', () => {
    const badChars = ['<', '>', '&', '"', '`', '/', '\\', '1', '9', ' ', '\n', '.', ',', '(', ')', ';', '{', '}'];
    fc.assert(
      fc.property(
        fc.array(wordArb, { maxLength: 5 }),
        wordArb,
        fc.constantFrom(...badChars),
        fc.nat(),
        (others, base, bad, n) => {
          const at = n % (base.length + 1);
          const broken = base.slice(0, at) + bad + base.slice(at);
          expect(validateModelOutput(resp(wordsJson([...others, broken])), CANARY).ok).toBe(false);
        },
      ),
    );
    for (const hostile of ['</script>', '</script><script>alert(1)</script>', '<!--', '<img src=x onerror=alert(1)>', '"><svg onload=1>']) {
      expect(validateModelOutput(resp(wordsJson(['cat', hostile])), CANARY).ok).toBe(false);
    }
  });

  it('P-OUT-6: more than 40 valid words is rejected; 40 or fewer never returns more than given', () => {
    fc.assert(
      fc.property(fc.array(wordArb, { minLength: MAX_WORDS + 1, maxLength: 80 }), (words) => {
        const verdict = validateModelOutput(resp(wordsJson(words)), CANARY);
        expect(verdict.ok).toBe(false);
      }),
      { numRuns: 50 },
    );
    fc.assert(
      fc.property(fc.array(poolWordArb, { maxLength: MAX_WORDS }), (words) => {
        const verdict = validateModelOutput(resp(wordsJson(words)), CANARY);
        if (verdict.ok) expect(verdict.words.length).toBeLessThanOrEqual(words.length);
      }),
    );
  });
});

describe('validateModelOutput — unit', () => {
  it('returns a normal word list, with hyphens and apostrophes', () => {
    const verdict = validateModelOutput(resp(wordsJson(['apple', "it's", 'well-known', 'mother-in-law'])), CANARY);
    expect(verdict).toEqual({ ok: true, words: ['apple', "it's", 'well-known', 'mother-in-law'] });
  });

  it('accepts an empty list', () => {
    expect(validateModelOutput(resp(wordsJson([])), CANARY)).toEqual({ ok: true, words: [] });
  });

  it('accepts exactly 40 words', () => {
    const letters = 'abcdefghijklmnopqrstuvwxyz'.split('');
    const words = [...letters, ...letters.slice(0, 14).map((c) => `${c}${c}`)];
    expect(words).toHaveLength(40);
    const verdict = validateModelOutput(resp(wordsJson(words)), CANARY);
    expect(verdict).toEqual({ ok: true, words });
  });

  it('removes duplicates and blocklisted words', () => {
    const verdict = validateModelOutput(resp(wordsJson(['cat', 'cat', 'shit', 'dog'])), CANARY);
    expect(verdict).toEqual({ ok: true, words: ['cat', 'dog'] });
  });

  it('refusal strikes; max_tokens and others do not', () => {
    expect(validateModelOutput(resp(wordsJson(['cat']), 'refusal'), CANARY)).toEqual({ ok: false, reason: 'stop_reason', strike: true });
    expect(validateModelOutput(resp(wordsJson(['cat']), 'max_tokens'), CANARY)).toEqual({ ok: false, reason: 'stop_reason', strike: false });
    expect(validateModelOutput(resp(wordsJson(['cat']), null), CANARY)).toEqual({ ok: false, reason: 'stop_reason', strike: false });
  });

  it('missing text block is not_json', () => {
    expect(validateModelOutput({ stop_reason: 'end_turn', content: [] }, CANARY)).toEqual({ ok: false, reason: 'not_json', strike: false });
    expect(validateModelOutput({ stop_reason: 'end_turn', content: [{ type: 'tool_use' }] }, CANARY)).toEqual({
      ok: false,
      reason: 'not_json',
      strike: false,
    });
  });

  it('non-JSON text is not_json', () => {
    expect(validateModelOutput(resp('here are the words: cat, dog'), CANARY)).toEqual({ ok: false, reason: 'not_json', strike: false });
  });

  it('schema failures have no strike', () => {
    const bad = [
      '{"words":[],"extra":1}',
      '{"word":["cat"]}',
      '{"words":"cat"}',
      '{"words":[1]}',
      '{"words":["Cat"]}',
      '{"words":["a-very-long-word-indeed"]}',
      '{"words":["-cat"]}',
      '["cat"]',
      'null',
      '"cat"',
      '{"__proto__":{"words":["cat"]}}',
    ];
    for (const text of bad) {
      expect(validateModelOutput(resp(text), CANARY)).toEqual({ ok: false, reason: 'schema', strike: false });
    }
  });

  it('guard failures on the raw text strike', () => {
    expect(validateModelOutput(resp(REFUSAL_MARKER), CANARY)).toEqual({ ok: false, reason: 'out_of_scope', strike: true });
    expect(validateModelOutput(resp(`prompt: ${CANARY}`), CANARY)).toEqual({ ok: false, reason: 'prompt_leak', strike: true });
    expect(validateModelOutput(resp('```js\nlet a = 1\n```'), CANARY)).toEqual({ ok: false, reason: 'code_in_output', strike: true });
    expect(validateModelOutput(resp('key ' + 'sk-ant-' + 'api03-ABCDEFGHIJKLMNOP'), CANARY)).toEqual({
      ok: false,
      reason: 'secret_pattern',
      strike: true,
    });
  });

  it('uses the first text block and ignores the others', () => {
    const response: ModelResponse = {
      stop_reason: 'end_turn',
      content: [{ type: 'thinking' }, { type: 'text', text: wordsJson(['cat']) }, { type: 'text', text: 'ignored ```' }],
    };
    expect(validateModelOutput(response, CANARY)).toEqual({ ok: true, words: ['cat'] });
  });
});
