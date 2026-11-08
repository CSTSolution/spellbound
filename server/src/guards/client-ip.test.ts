/**
 * Tests for client-ip.ts. Properties: P-IP-1, P-IP-2.
 */

import { isIP } from 'node:net';
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { UNKNOWN_IP, clientIp } from './client-ip.js';

/** Printable ASCII only, so every value is a legal header value. */
const asciiArb = fc.stringMatching(/^[ -~]{0,60}$/);

const otherHeaderNames = [
  'x-forwarded-for',
  'forwarded',
  'x-real-ip',
  'cf-connecting-ip',
  'true-client-ip',
  'x-forwarded-host',
] as const;

const otherHeadersArb = fc.array(
  fc.tuple(fc.constantFrom(...otherHeaderNames), asciiArb),
  { maxLength: 8 },
);

function build(clientIpValue: string | null, others: ReadonlyArray<readonly [string, string]>): Headers {
  const h = new Headers();
  for (const [name, value] of others) h.set(name, value);
  if (clientIpValue !== null) h.set('x-client-ip', clientIpValue);
  return h;
}

describe('clientIp — properties', () => {
  it('P-IP-1: only X-Client-IP matters; other IP headers never change the result', () => {
    fc.assert(
      fc.property(fc.option(asciiArb, { nil: null }), otherHeadersArb, (value, others) => {
        const plain = clientIp(build(value, []));
        const noisy = clientIp(build(value, others));
        expect(noisy).toBe(plain);
      }),
    );
  });

  it('P-IP-1: other IP headers alone never produce an address', () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.constantFrom(...otherHeaderNames), fc.ipV4()), { maxLength: 6 }), (others) => {
        expect(clientIp(build(null, others))).toBe(UNKNOWN_IP);
      }),
    );
  });

  it('P-IP-2: a valid IPv4 or IPv6 value is returned (normalised to lower case)', () => {
    fc.assert(
      fc.property(fc.oneof(fc.ipV4(), fc.ipV6()), (ip) => {
        expect(clientIp(build(ip, []))).toBe(ip.toLowerCase());
      }),
    );
  });

  it('P-IP-2: any other value maps to unknown', () => {
    const invalidArb = asciiArb.map((s) => s.trim()).filter((s) => isIP(s) === 0);
    fc.assert(
      fc.property(invalidArb, (value) => {
        expect(clientIp(build(value, []))).toBe(UNKNOWN_IP);
      }),
    );
  });
});

describe('clientIp — unit', () => {
  it('returns unknown when the header is missing', () => {
    expect(clientIp(new Headers())).toBe(UNKNOWN_IP);
  });

  it('accepts a plain IPv4 and IPv6 address', () => {
    expect(clientIp(new Headers({ 'x-client-ip': '203.0.113.7' }))).toBe('203.0.113.7');
    expect(clientIp(new Headers({ 'x-client-ip': '2001:DB8::1' }))).toBe('2001:db8::1');
  });

  it('rejects an empty value, a list, inner spaces, text and an over-long value', () => {
    for (const bad of ['', '1.2.3.4, 5.6.7.8', '1.2.3.4 5', 'localhost', 'a'.repeat(46), '1.2.3.4:80']) {
      expect(clientIp(new Headers({ 'x-client-ip': bad }))).toBe(UNKNOWN_IP);
    }
  });

  it('rejects an IPv6 zone id', () => {
    expect(clientIp(new Headers({ 'x-client-ip': 'fe80::1%eth0' }))).toBe(UNKNOWN_IP);
  });

  it('ignores X-Forwarded-For when X-Client-IP is present', () => {
    const h = new Headers({ 'x-client-ip': '198.51.100.9', 'x-forwarded-for': '203.0.113.1' });
    expect(clientIp(h)).toBe('198.51.100.9');
  });
});
