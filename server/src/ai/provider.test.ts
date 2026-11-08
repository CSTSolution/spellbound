/**
 * Tests for the refund rule `providerNeverBilled` (design 3.7, P-BUD-5).
 * Imports provider.ts only, never the SDK (SNAP-15.3).
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { ProviderError, providerNeverBilled, type ProviderErrorKind } from './provider.js';

const KINDS: readonly ProviderErrorKind[] = ['rate_limited', 'status', 'timeout', 'connection', 'unknown'];

function reference(kind: ProviderErrorKind, status: number | undefined): boolean {
  if (kind === 'connection') return true;
  if (kind === 'status' || kind === 'rate_limited') {
    return status !== undefined && Number.isInteger(status) && status >= 400 && status <= 499;
  }
  return false;
}

describe('providerNeverBilled', () => {
  it('refunds provider 4xx rejections', () => {
    for (const s of [400, 401, 403, 404, 413, 422, 499]) {
      expect(providerNeverBilled(new ProviderError('status', s))).toBe(true);
    }
    expect(providerNeverBilled(new ProviderError('rate_limited', 429))).toBe(true);
  });

  it('refunds a connection error that never reached the model', () => {
    expect(providerNeverBilled(new ProviderError('connection'))).toBe(true);
  });

  it('keeps charging 5xx, timeouts and unknown errors', () => {
    for (const s of [500, 502, 503, 529]) expect(providerNeverBilled(new ProviderError('status', s))).toBe(false);
    expect(providerNeverBilled(new ProviderError('timeout'))).toBe(false);
    expect(providerNeverBilled(new ProviderError('unknown'))).toBe(false);
    expect(providerNeverBilled(new ProviderError('status'))).toBe(false);
  });

  it('keeps charging anything that is not a ProviderError', () => {
    for (const v of [new Error('x'), null, undefined, 'status', { kind: 'connection' }, 401]) {
      expect(providerNeverBilled(v)).toBe(false);
    }
  });

  it('P-BUD-5: matches the reference rule for any kind and status', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...KINDS),
        fc.option(fc.oneof(fc.integer({ min: -1000, max: 1000 }), fc.double()), { nil: undefined }),
        (kind, status) => {
          expect(providerNeverBilled(new ProviderError(kind, status))).toBe(reference(kind, status));
        },
      ),
    );
  });
});
