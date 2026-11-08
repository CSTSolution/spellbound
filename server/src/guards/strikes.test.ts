/**
 * Tests for strikes.ts. Property: P-STR-1. Plus unit tests for block expiry
 * and idle sweeping.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { BLOCK_MS, STRIKE_WINDOW_MS, StrikeBlocker } from './strikes.js';

const W = STRIKE_WINDOW_MS;

function make(deviceThreshold: number, maxKeys = 10_000): StrikeBlocker {
  return new StrikeBlocker({ maxKeys, deviceThreshold, ipThreshold: 10 });
}

describe('StrikeBlocker — P-STR-1', () => {
  it('fewer than N strikes inside one window never block', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 6 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.array(fc.integer({ min: 0, max: W - 1 }), { maxLength: 5 }),
        (n, start, offsets) => {
          const strikes = make(n);
          const times = offsets.slice(0, n - 1).sort((a, b) => a - b);
          for (const offset of times) {
            strikes.strike('device:d', start + offset);
            expect(strikes.isBlocked('device:d', start + offset)).toBe(false);
          }
        },
      ),
    );
  });

  it('the Nth strike inside the window blocks, and the block ends after 15 minutes', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.array(fc.integer({ min: 0, max: W - 1 }), { minLength: 6, maxLength: 6 }),
        (n, start, offsets) => {
          const strikes = make(n);
          const times = offsets.slice(0, n).sort((a, b) => a - b);
          for (const offset of times) strikes.strike('device:d', start + offset);
          const last = start + (times[times.length - 1] ?? 0);
          expect(strikes.isBlocked('device:d', last)).toBe(true);
          expect(strikes.isBlocked('device:d', last + BLOCK_MS - 1)).toBe(true);
          expect(strikes.isBlocked('device:d', last + BLOCK_MS)).toBe(false);
        },
      ),
    );
  });

  it('strikes spaced a full window apart never block', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 6 }), fc.integer({ min: 1, max: 20 }), (n, count) => {
        const strikes = make(n);
        for (let i = 0; i < count; i++) {
          strikes.strike('device:d', i * W);
          expect(strikes.isBlocked('device:d', i * W)).toBe(false);
        }
      }),
    );
  });
});

describe('StrikeBlocker — unit', () => {
  it('uses the IP threshold for ip: keys and the device threshold for others', () => {
    const strikes = new StrikeBlocker({ maxKeys: 100, deviceThreshold: 2, ipThreshold: 4 });
    for (let i = 0; i < 3; i++) strikes.strike('ip:1.2.3.4', 0);
    expect(strikes.isBlocked('ip:1.2.3.4', 0)).toBe(false);
    strikes.strike('ip:1.2.3.4', 0);
    expect(strikes.isBlocked('ip:1.2.3.4', 0)).toBe(true);

    strikes.strike('device:x', 0);
    expect(strikes.isBlocked('device:x', 0)).toBe(false);
    strikes.strike('device:x', 0);
    expect(strikes.isBlocked('device:x', 0)).toBe(true);
  });

  it('the default thresholds are 5 for a device and 10 for an IP', () => {
    const strikes = new StrikeBlocker({ maxKeys: 100, deviceThreshold: 5, ipThreshold: 10 });
    for (let i = 0; i < 4; i++) strikes.strike('device:x', i);
    expect(strikes.isBlocked('device:x', 10)).toBe(false);
    strikes.strike('device:x', 4);
    expect(strikes.isBlocked('device:x', 10)).toBe(true);
    for (let i = 0; i < 9; i++) strikes.strike('ip:9.9.9.9', i);
    expect(strikes.isBlocked('ip:9.9.9.9', 10)).toBe(false);
    strikes.strike('ip:9.9.9.9', 9);
    expect(strikes.isBlocked('ip:9.9.9.9', 10)).toBe(true);
  });

  it('a block expires after exactly 15 minutes and reports the remaining seconds', () => {
    const strikes = make(1);
    strikes.strike('device:d', 1000);
    expect(strikes.blockRemainingSec('device:d', 1000)).toBe(15 * 60);
    expect(strikes.blockRemainingSec('device:d', 1000 + BLOCK_MS - 1)).toBe(1);
    expect(strikes.isBlocked('device:d', 1000 + BLOCK_MS - 1)).toBe(true);
    expect(strikes.isBlocked('device:d', 1000 + BLOCK_MS)).toBe(false);
    expect(strikes.blockRemainingSec('device:d', 1000 + BLOCK_MS)).toBe(0);
  });

  it('counting starts again after a block', () => {
    const strikes = make(2);
    strikes.strike('device:d', 0);
    strikes.strike('device:d', 1);
    const after = BLOCK_MS + 10;
    expect(strikes.isBlocked('device:d', after)).toBe(false);
    strikes.strike('device:d', after);
    expect(strikes.isBlocked('device:d', after)).toBe(false);
    strikes.strike('device:d', after + 1);
    expect(strikes.isBlocked('device:d', after + 1)).toBe(true);
  });

  it('an unknown key is not blocked', () => {
    expect(make(3).isBlocked('device:nobody', 0)).toBe(false);
  });

  it('sweeps idle keys, keeps blocked keys until the block ends', () => {
    const strikes = make(3);
    strikes.strike('device:quiet', 0); // below threshold, idle after the window
    for (let i = 0; i < 3; i++) strikes.strike('device:bad', 0); // blocked until BLOCK_MS
    expect(strikes.size).toBe(2);

    strikes.sweep(W); // window over: 'quiet' is idle, 'bad' is still blocked
    expect(strikes.size).toBe(1);
    expect(strikes.isBlocked('device:bad', W)).toBe(true);

    strikes.sweep(BLOCK_MS - 1);
    expect(strikes.size).toBe(1);
    strikes.sweep(BLOCK_MS);
    expect(strikes.size).toBe(0);
  });

  it('sweeps automatically every 500 strikes', () => {
    const strikes = make(5);
    for (let i = 0; i < 499; i++) strikes.strike(`device:k${i}`, 0);
    expect(strikes.size).toBe(499);
    strikes.strike('device:fresh', W + 1);
    expect(strikes.size).toBe(1);
  });

  it('never holds more than maxKeys keys', () => {
    const strikes = make(5, 3);
    for (let i = 0; i < 50; i++) {
      strikes.strike(`device:k${i}`, i);
      expect(strikes.size).toBeLessThanOrEqual(3);
    }
  });
});
