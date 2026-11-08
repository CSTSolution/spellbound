/**
 * Tests for shared/safety/blocklist.ts
 * Refs: SNAP-14.3.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { KID_BLOCKLIST, isBlocked } from './blocklist.js';

describe('KID_BLOCKLIST', () => {
  it('has only non-empty lowercase letter entries', () => {
    expect(KID_BLOCKLIST.length).toBeGreaterThan(0);
    for (const entry of KID_BLOCKLIST) {
      expect(entry).toMatch(/^[a-z]+$/);
    }
  });

  it('has no duplicates', () => {
    expect(new Set(KID_BLOCKLIST).size).toBe(KID_BLOCKLIST.length);
  });
});

describe('isBlocked', () => {
  it('blocks every entry, in any case', () => {
    for (const entry of KID_BLOCKLIST) {
      expect(isBlocked(entry)).toBe(true);
      expect(isBlocked(entry.toUpperCase())).toBe(true);
    }
  });

  it('blocks entries with inserted hyphens and apostrophes', () => {
    for (const entry of KID_BLOCKLIST) {
      const spaced = entry.split('').join('-');
      const quoted = entry.split('').join("'");
      expect(isBlocked(spaced)).toBe(true);
      expect(isBlocked(quoted)).toBe(true);
    }
  });

  it('does not block innocent words', () => {
    for (const word of ['cat', 'class', 'assess', 'grape', 'scunthorpe', "don't", 'well-known']) {
      expect(isBlocked(word)).toBe(false);
    }
  });

  it('does not block a word that merely contains an entry (no substring match)', () => {
    for (const entry of KID_BLOCKLIST) {
      expect(isBlocked(`x${entry}`)).toBe(false);
      expect(isBlocked(`${entry}x`)).toBe(false);
    }
  });

  it('property: never throws and only blocks words whose normal form is an entry', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const normal = s.toLowerCase().replace(/['\-]/g, '');
        expect(isBlocked(s)).toBe(KID_BLOCKLIST.includes(normal));
      }),
    );
  });
});
