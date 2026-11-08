import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { isBlocked } from '../safety/blocklist.js';
import { SAY_WORD_RE, parseSayWord } from './voice-word.js';

describe('parseSayWord', () => {
  it('accepts plain lowercase words', () => {
    expect(parseSayWord('cat')).toEqual({ ok: true, word: 'cat' });
    expect(parseSayWord('a')).toEqual({ ok: true, word: 'a' });
    expect(parseSayWord('a'.repeat(20)).ok).toBe(true);
  });
  it('rejects bad input without repairing it', () => {
    for (const bad of ['', 'a'.repeat(21), 'Cat', 'ca t', 'cat\n', ' cat', "it's", 'a-b', 'shit', 'cat1']) {
      expect(parseSayWord(bad).ok).toBe(false);
    }
  });
  it('rejects non-strings', () => {
    for (const bad of [null, undefined, 1, {}, ['cat'], true]) {
      expect(parseSayWord(bad).ok).toBe(false);
    }
  });
  it('exports a regex without the m flag', () => {
    expect(SAY_WORD_RE.multiline).toBe(false);
  });
});

describe('P1: parseSayWord matches a reference', () => {
  const reference = (s: string): boolean => /^[a-z]{1,20}$/.test(s) && !isBlocked(s);

  it('agrees on arbitrary strings', () => {
    fc.assert(fc.property(fc.string({ unit: 'binary', maxLength: 30 }), (s) => {
      expect(parseSayWord(s).ok).toBe(reference(s));
    }));
  });
  it('agrees on strings built from letters and nasty pieces', () => {
    const piece = fc.constantFrom('a', 'b', 'z', 'A', '..', '/', '\\', '%', '\0', '\n', ' ', "'", '-', 'é', 'ｃ');
    fc.assert(fc.property(fc.array(piece, { maxLength: 25 }).map((p) => p.join('')), (s) => {
      expect(parseSayWord(s).ok).toBe(reference(s));
    }));
  });
  it('accepts every 1..20 letter string that is not blocked', () => {
    fc.assert(fc.property(fc.stringMatching(/^[a-z]{1,20}$/), (s) => {
      expect(parseSayWord(s).ok).toBe(!isBlocked(s));
    }));
  });
});
