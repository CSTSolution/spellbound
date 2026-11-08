import { describe, expect, it } from 'vitest';
import { DEFAULT_LIMITS } from '../config.js';
import { RateLimiter, sayDeviceRules, sayIpRules } from './rate-limiter.js';

describe('say rate rules', () => {
  it('use the LIMIT_SAY_* numbers, minute then day', () => {
    expect(sayDeviceRules(DEFAULT_LIMITS)).toEqual([
      { windowMs: 60_000, max: 30 },
      { windowMs: 86_400_000, max: 300 },
    ]);
    expect(sayIpRules(DEFAULT_LIMITS)).toEqual([
      { windowMs: 60_000, max: 60 },
      { windowMs: 86_400_000, max: 1000 },
    ]);
  });

  it('follow overridden limits', () => {
    const limits = { ...DEFAULT_LIMITS, sayDevicePerMin: 2, sayIpPerDay: 7 };
    expect(sayDeviceRules(limits)[0]?.max).toBe(2);
    expect(sayIpRules(limits)[1]?.max).toBe(7);
  });

  it('block the call after max hits in a minute', () => {
    const limiter = new RateLimiter({ maxKeys: 10 });
    const rules = sayDeviceRules({ ...DEFAULT_LIMITS, sayDevicePerMin: 2 });
    expect(limiter.hit('say:k', rules, 1000).allowed).toBe(true);
    expect(limiter.hit('say:k', rules, 1001).allowed).toBe(true);
    expect(limiter.hit('say:k', rules, 1002).allowed).toBe(false);
  });
});
