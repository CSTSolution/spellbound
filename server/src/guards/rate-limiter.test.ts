/**
 * Tests for rate-limiter.ts.
 * Properties: P-RL-1 (model equivalence), P-RL-2, P-RL-3 (blocked calls count),
 * P-RL-4, P-RL-5 (bounded memory), P-RL-6 (refund).
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { DEFAULT_LIMITS } from '../config.js';
import {
  RateLimiter,
  SWEEP_EVERY_HITS,
  deviceRules,
  ipRules,
  mintRules,
  type Rule,
} from './rate-limiter.js';

const BIG = 100_000;

const ruleArb: fc.Arbitrary<Rule> = fc.record({
  windowMs: fc.integer({ min: 1, max: 5000 }),
  max: fc.integer({ min: 1, max: 5 }),
});
const rulesArb = fc.array(ruleArb, { minLength: 1, maxLength: 3 });

const keyArb = fc.constantFrom('a', 'b', 'c');
const opsArb = fc.array(fc.record({ key: keyArb, dt: fc.integer({ min: 0, max: 3000 }) }), { maxLength: 60 });

/** Naive reference: append every hit; count hits inside each window. */
class CountEverything {
  private readonly hits = new Map<string, number[]>();
  hit(key: string, rules: readonly Rule[], now: number): boolean {
    const list = this.hits.get(key) ?? [];
    list.push(now);
    this.hits.set(key, list);
    return rules.every((r) => list.filter((t) => now - t < r.windowMs).length <= r.max);
  }
  drop(key: string): void {
    this.hits.get(key)?.pop();
  }
}

/** Wrong reference: records a hit only when it is allowed (like the vendored Limiter). */
class SkipBlocked {
  private readonly hits = new Map<string, number[]>();
  hit(key: string, rules: readonly Rule[], now: number): boolean {
    const list = this.hits.get(key) ?? [];
    const allowed = rules.every((r) => list.filter((t) => now - t < r.windowMs).length + 1 <= r.max);
    if (allowed) list.push(now);
    this.hits.set(key, list);
    return allowed;
  }
}

describe('RateLimiter — properties', () => {
  it('P-RL-1: same allowed results as the count-everything reference', () => {
    fc.assert(
      fc.property(rulesArb, opsArb, (rules, ops) => {
        const limiter = new RateLimiter({ maxKeys: BIG });
        const reference = new CountEverything();
        let now = 0;
        for (const op of ops) {
          now += op.dt;
          expect(limiter.hit(op.key, rules, now).allowed).toBe(reference.hit(op.key, rules, now));
        }
      }),
    );
  });

  it('P-RL-2: in any window of a rule, at most `max` calls are allowed', () => {
    fc.assert(
      fc.property(rulesArb, fc.array(fc.integer({ min: 0, max: 1500 }), { maxLength: 80 }), (rules, deltas) => {
        const limiter = new RateLimiter({ maxKeys: BIG });
        const allowedTimes: number[] = [];
        let now = 0;
        for (const dt of deltas) {
          now += dt;
          if (limiter.hit('k', rules, now).allowed) allowedTimes.push(now);
        }
        for (const rule of rules) {
          for (const t of allowedTimes) {
            const inWindow = allowedTimes.filter((u) => u <= t && t - u < rule.windowMs).length;
            expect(inWindow).toBeLessThanOrEqual(rule.max);
          }
        }
      }),
    );
  });

  it('P-RL-3: blocked hits count (matches count-everything, not skip-blocked)', () => {
    // Example from the design: window 10 s, max 1; hits at 0, 5, 12.
    const rules: Rule[] = [{ windowMs: 10_000, max: 1 }];
    const limiter = new RateLimiter({ maxKeys: BIG });
    expect(limiter.hit('k', rules, 0).allowed).toBe(true);
    expect(limiter.hit('k', rules, 5_000).allowed).toBe(false);
    expect(limiter.hit('k', rules, 12_000).allowed).toBe(false);

    // A limiter that skips blocked hits would allow t = 12 s: the two differ.
    const skip = new SkipBlocked();
    expect(skip.hit('k', rules, 0)).toBe(true);
    expect(skip.hit('k', rules, 5_000)).toBe(false);
    expect(skip.hit('k', rules, 12_000)).toBe(true);

    // And on generated input the real limiter always equals count-everything.
    fc.assert(
      fc.property(rulesArb, opsArb, (genRules, ops) => {
        const real = new RateLimiter({ maxKeys: BIG });
        const reference = new CountEverything();
        let now = 0;
        for (const op of ops) {
          now += op.dt;
          expect(real.hit(op.key, genRules, now).allowed).toBe(reference.hit(op.key, genRules, now));
        }
      }),
    );
  });

  it('P-RL-4: hits on one key never change results for another key', () => {
    fc.assert(
      fc.property(rulesArb, opsArb, (rules, ops) => {
        const alone = new RateLimiter({ maxKeys: BIG });
        const mixed = new RateLimiter({ maxKeys: BIG });
        let now = 0;
        for (const op of ops) {
          now += op.dt;
          // Extra traffic on other keys in the mixed limiter.
          mixed.hit('noise-1', rules, now);
          mixed.hit('noise-2', rules, now);
          if (op.key === 'a') {
            expect(mixed.hit('a', rules, now).allowed).toBe(alone.hit('a', rules, now).allowed);
          }
        }
      }),
    );
  });

  it('P-RL-5: stored timestamps per key stay within max rule + 1, and key count within maxKeys', () => {
    const manyKeys = fc.constantFrom('k0', 'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8', 'k9');
    fc.assert(
      fc.property(
        rulesArb,
        fc.integer({ min: 1, max: 5 }),
        fc.array(fc.record({ key: manyKeys, dt: fc.integer({ min: 0, max: 3000 }) }), { maxLength: 120 }),
        (rules, maxKeys, ops) => {
          const limiter = new RateLimiter({ maxKeys });
          const cap = Math.max(...rules.map((r) => r.max)) + 1;
          let now = 0;
          for (const op of ops) {
            now += op.dt;
            limiter.hit(op.key, rules, now);
            expect(limiter.size).toBeLessThanOrEqual(maxKeys);
            expect(limiter.storedCount(op.key)).toBeLessThanOrEqual(cap);
          }
          // Long after the last hit, a sweep removes every idle key.
          const longest = Math.max(...rules.map((r) => r.windowMs));
          limiter.sweep(now + longest + 1);
          expect(limiter.size).toBe(0);
        },
      ),
    );
  });

  it('P-RL-5: the least recently used live key is evicted at maxKeys', () => {
    const rules: Rule[] = [{ windowMs: 60_000, max: 5 }];
    const limiter = new RateLimiter({ maxKeys: 3 });
    limiter.hit('k1', rules, 1);
    limiter.hit('k2', rules, 2);
    limiter.hit('k3', rules, 3);
    limiter.hit('k1', rules, 4); // k1 is now the most recently used; k2 the least
    limiter.hit('k4', rules, 5); // over the cap: k2 is evicted
    expect(limiter.size).toBe(3);
    expect(limiter.storedCount('k2')).toBe(0);
    expect(limiter.storedCount('k1')).toBeGreaterThan(0);
    expect(limiter.storedCount('k3')).toBeGreaterThan(0);
    expect(limiter.storedCount('k4')).toBeGreaterThan(0);
  });

  it('P-RL-5: idle keys are swept automatically every 500 hits', () => {
    const rules: Rule[] = [{ windowMs: 1000, max: 5 }];
    const limiter = new RateLimiter({ maxKeys: 10_000 });
    for (let i = 0; i < SWEEP_EVERY_HITS - 1; i++) limiter.hit(`k${i}`, rules, 0);
    expect(limiter.size).toBe(SWEEP_EVERY_HITS - 1);
    // The 500th hit happens long after the window: the sweep runs first.
    limiter.hit('fresh', rules, 5000);
    expect(limiter.size).toBe(1);
  });

  it('P-RL-5: when full of live keys it still stays within maxKeys', () => {
    const rules: Rule[] = [{ windowMs: 60_000, max: 5 }];
    const limiter = new RateLimiter({ maxKeys: 10 });
    for (let i = 0; i < 200; i++) limiter.hit(`k${i}`, rules, i);
    expect(limiter.size).toBe(10);
  });

  it('P-RL-6: hit then refund equals never having seen the hit', () => {
    const opArb = fc.record({ key: keyArb, dt: fc.integer({ min: 0, max: 3000 }), refunded: fc.boolean() });
    fc.assert(
      fc.property(rulesArb, fc.array(opArb, { maxLength: 60 }), (rules, ops) => {
        const real = new RateLimiter({ maxKeys: BIG });
        const reference = new CountEverything();
        let now = 0;
        for (const op of ops) {
          now += op.dt;
          const result = real.hit(op.key, rules, now);
          if (op.refunded) {
            // The refunded call is undone in the real limiter and never seen by the reference.
            real.refund(op.key);
          } else {
            expect(result.allowed).toBe(reference.hit(op.key, rules, now));
          }
        }
      }),
    );
  });

  it('P-RL-6: refund on an unknown or empty key is a no-op and never throws', () => {
    const limiter = new RateLimiter({ maxKeys: 10 });
    expect(() => limiter.refund('nobody')).not.toThrow();
    const rules: Rule[] = [{ windowMs: 1000, max: 1 }];
    limiter.hit('k', rules, 0);
    limiter.refund('k');
    expect(() => limiter.refund('k')).not.toThrow();
    expect(limiter.size).toBe(0);
  });
});

describe('RateLimiter — unit', () => {
  it('allows up to max then blocks, with a retry time of at least 1 s', () => {
    const rules: Rule[] = [{ windowMs: 60_000, max: 3 }];
    const limiter = new RateLimiter({ maxKeys: 100 });
    expect(limiter.hit('k', rules, 0).allowed).toBe(true);
    expect(limiter.hit('k', rules, 1000).allowed).toBe(true);
    expect(limiter.hit('k', rules, 2000).allowed).toBe(true);
    const blocked = limiter.hit('k', rules, 3000);
    expect(blocked.allowed).toBe(false);
    // Oldest in-window hit is at 0 and leaves the window at 60 000 ms: 57 s from now.
    expect(blocked.retryAfterSec).toBe(57);
  });

  it('reports the rule that is exceeded (daily rule gives a longer wait)', () => {
    const rules: Rule[] = [
      { windowMs: 1000, max: 100 },
      { windowMs: 10_000, max: 1 },
    ];
    const limiter = new RateLimiter({ maxKeys: 100 });
    limiter.hit('k', rules, 0);
    const blocked = limiter.hit('k', rules, 500);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBe(10); // ceil(9.5)
  });

  it('is allowed again once the window has passed', () => {
    const rules: Rule[] = [{ windowMs: 1000, max: 1 }];
    const limiter = new RateLimiter({ maxKeys: 100 });
    limiter.hit('k', rules, 0);
    limiter.hit('k', rules, 10); // blocked, but recorded
    expect(limiter.hit('k', rules, 1011).allowed).toBe(true);
  });

  it('builds the default rule sets from the limits', () => {
    expect(deviceRules(DEFAULT_LIMITS)).toEqual([
      { windowMs: 60_000, max: 3 },
      { windowMs: 86_400_000, max: 10 },
    ]);
    expect(ipRules(DEFAULT_LIMITS)).toEqual([
      { windowMs: 60_000, max: 10 },
      { windowMs: 86_400_000, max: 50 },
    ]);
    expect(mintRules(DEFAULT_LIMITS)).toEqual([
      { windowMs: 3_600_000, max: 5 },
      { windowMs: 86_400_000, max: 20 },
    ]);
  });
});
