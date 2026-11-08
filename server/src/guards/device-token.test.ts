/**
 * Tests for device-token.ts. Properties: P-TOK-1, P-TOK-2, P-TOK-3, P-TOK-4.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  MAX_TOKEN_CHARS,
  TOKEN_TTL_SEC,
  deviceHash,
  issueToken,
  verifyToken,
} from './device-token.js';

const SECRET = 'unit-test-secret-unit-test-secret-1234';
const OTHER_SECRET = 'another-secret-another-secret-another-1';

const idArb = fc.uint8Array({ minLength: 16, maxLength: 16 });
const nowArb = fc.integer({ min: 0, max: 2_000_000_000 });
const secretArb = fc.string({ minLength: 32, maxLength: 64 });
const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

describe('device token — properties', () => {
  it('P-TOK-1: round trip returns the same device id until expiry', () => {
    fc.assert(
      fc.property(idArb, secretArb, nowArb, fc.integer({ min: 0, max: TOKEN_TTL_SEC - 1 }), (id, secret, now, later) => {
        const token = issueToken(id, secret, now);
        const result = verifyToken(token, secret, now + later);
        expect(result.ok).toBe(true);
        if (result.ok) expect(Array.from(result.deviceId)).toEqual(Array.from(id));
      }),
    );
  });

  it('P-TOK-2: changing any one character makes the token invalid and never throws', () => {
    fc.assert(
      fc.property(idArb, nowArb, fc.nat(), fc.constantFrom(...(B64URL + '.!').split('')), (id, now, pos, replacement) => {
        const token = issueToken(id, SECRET, now);
        const i = pos % token.length;
        fc.pre(token[i] !== replacement);
        const tampered = token.slice(0, i) + replacement + token.slice(i + 1);
        expect(verifyToken(tampered, SECRET, now)).toEqual({ ok: false });
      }),
      { numRuns: 300 },
    );
  });

  it('P-TOK-3: a different secret, or now at or after expiry, is invalid', () => {
    fc.assert(
      fc.property(idArb, nowArb, secretArb, secretArb, fc.nat({ max: 1_000_000 }), (id, now, s1, s2, extra) => {
        fc.pre(s1 !== s2);
        const token = issueToken(id, s1, now);
        expect(verifyToken(token, s2, now)).toEqual({ ok: false });
        expect(verifyToken(token, s1, now + TOKEN_TTL_SEC + extra)).toEqual({ ok: false });
      }),
    );
  });

  it('P-TOK-4: garbage never throws and is invalid', () => {
    const garbage = fc.oneof(
      fc.string({ maxLength: 400 }),
      fc.string({ unit: 'binary', maxLength: 300 }),
      fc.array(fc.string({ maxLength: 30 }), { maxLength: 8 }).map((parts) => parts.join('.')),
      fc.constant(''),
      fc.constant('sb1...'),
      fc.constant('x'.repeat(MAX_TOKEN_CHARS + 1)),
      fc.constant('.'.repeat(300)),
    );
    fc.assert(
      fc.property(garbage, nowArb, (text, now) => {
        expect(verifyToken(text, SECRET, now)).toEqual({ ok: false });
      }),
    );
  });
});

describe('device token — unit', () => {
  const id = new Uint8Array(16).fill(7);
  const now = 1_700_000_000;

  it('has the documented shape and expiry', () => {
    const token = issueToken(id, SECRET, now);
    const parts = token.split('.');
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe('sb1');
    expect(parts[1]).toHaveLength(22);
    expect(parts[2]).toBe(String(now + TOKEN_TTL_SEC));
    expect(parts[3]).toHaveLength(43);
  });

  it('is valid one second before expiry and invalid at expiry', () => {
    const token = issueToken(id, SECRET, now);
    expect(verifyToken(token, SECRET, now + TOKEN_TTL_SEC - 1).ok).toBe(true);
    expect(verifyToken(token, SECRET, now + TOKEN_TTL_SEC).ok).toBe(false);
  });

  it('rejects the wrong secret', () => {
    expect(verifyToken(issueToken(id, SECRET, now), OTHER_SECRET, now).ok).toBe(false);
  });

  it('rejects an over-long token without computing anything', () => {
    expect(verifyToken(issueToken(id, SECRET, now) + 'a'.repeat(MAX_TOKEN_CHARS), SECRET, now).ok).toBe(false);
  });

  it('rejects an id that is not 16 bytes when issuing', () => {
    expect(() => issueToken(new Uint8Array(8), SECRET, now)).toThrow(RangeError);
  });

  it('deviceHash is 12 hex chars, stable, and differs per device and per secret', () => {
    const a = deviceHash(id, SECRET);
    expect(a).toMatch(/^[0-9a-f]{12}$/);
    expect(deviceHash(id, SECRET)).toBe(a);
    expect(deviceHash(new Uint8Array(16).fill(8), SECRET)).not.toBe(a);
    expect(deviceHash(id, OTHER_SECRET)).not.toBe(a);
  });
});
