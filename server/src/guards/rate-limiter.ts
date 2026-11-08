/**
 * In-memory sliding-window rate limiter.
 *
 * Differences from the vendored `Limiter` (design D5):
 *  - every hit is recorded, including hits that are blocked, so a client that
 *    keeps retrying stays limited (SNAP-9.5);
 *  - memory is bounded: a few timestamps per key, a sweep of idle keys every
 *    500 hits, and a `maxKeys` cap that evicts idle keys first and then the
 *    least recently used key (SNAP-9.12);
 *  - `refund` undoes the latest hit of a key (SNAP-12.1).
 *
 * The sweep is driven by calls, not by a timer, so tests need no real clock.
 *
 * Refs: SNAP-8.4, SNAP-9.5, SNAP-9.12, SNAP-12.1; design section 3.5.
 */

import type { Limits } from '../config.js';

export type Rule = { windowMs: number; max: number };

export type HitResult = {
  allowed: boolean;
  /** Whole seconds to wait before retrying; 0 when allowed, otherwise at least 1. */
  retryAfterSec: number;
};

export const SWEEP_EVERY_HITS = 500;

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

export function deviceRules(limits: Limits): Rule[] {
  return [
    { windowMs: MINUTE_MS, max: limits.devicePerMin },
    { windowMs: DAY_MS, max: limits.devicePerDay },
  ];
}

export function ipRules(limits: Limits): Rule[] {
  return [
    { windowMs: MINUTE_MS, max: limits.ipPerMin },
    { windowMs: DAY_MS, max: limits.ipPerDay },
  ];
}

/** /api/say rules per device: separate keys and limits from the photo route (VOICE-4.5). */
export function sayDeviceRules(limits: Limits): Rule[] {
  return [
    { windowMs: MINUTE_MS, max: limits.sayDevicePerMin },
    { windowMs: DAY_MS, max: limits.sayDevicePerDay },
  ];
}

/** /api/say rules per client IP. */
export function sayIpRules(limits: Limits): Rule[] {
  return [
    { windowMs: MINUTE_MS, max: limits.sayIpPerMin },
    { windowMs: DAY_MS, max: limits.sayIpPerDay },
  ];
}

/** Rules for POST /api/device (token minting), per client IP. */
export function mintRules(limits: Limits): Rule[] {
  return [
    { windowMs: HOUR_MS, max: limits.mintPerHour },
    { windowMs: DAY_MS, max: limits.mintPerDay },
  ];
}

type Entry = {
  /** Ascending timestamps; at most max(rule.max) + 1 of them. */
  times: number[];
  /** Longest window among the rules used by the latest hit. */
  longestMs: number;
};

export class RateLimiter {
  /** Map order = recency order: first key is the least recently used. */
  private readonly entries = new Map<string, Entry>();
  private readonly maxKeys: number;
  private hits = 0;

  constructor(opts: { maxKeys: number }) {
    this.maxKeys = Math.max(1, Math.floor(opts.maxKeys));
  }

  /** Number of keys currently stored. */
  get size(): number {
    return this.entries.size;
  }

  /** Number of timestamps stored for a key (0 if the key is unknown). */
  storedCount(key: string): number {
    return this.entries.get(key)?.times.length ?? 0;
  }

  /** Always records the hit. Returns whether the call is within every rule. */
  hit(key: string, rules: readonly Rule[], now: number): HitResult {
    this.hits += 1;
    if (this.hits % SWEEP_EVERY_HITS === 0) this.sweep(now);

    let longest = 0;
    let largestMax = 0;
    for (const rule of rules) {
      longest = Math.max(longest, rule.windowMs);
      largestMax = Math.max(largestMax, rule.max);
    }
    // Keeping the newest (largestMax + 1) timestamps is enough to decide every
    // rule exactly: a window count above `max` is already a rejection.
    const keep = largestMax + 1;

    let entry = this.entries.get(key);
    if (entry === undefined) {
      this.makeRoom(now);
      entry = { times: [], longestMs: longest };
    } else {
      // Re-insert below so this key becomes the most recently used.
      this.entries.delete(key);
    }
    entry.longestMs = longest;
    entry.times = entry.times.filter((t) => now - t < longest);
    entry.times.push(now);
    if (entry.times.length > keep) entry.times.splice(0, entry.times.length - keep);
    this.entries.set(key, entry);

    for (const rule of rules) {
      const inWindow = entry.times.filter((t) => now - t < rule.windowMs);
      if (inWindow.length > rule.max) {
        const oldest = inWindow[0] ?? now;
        const waitMs = oldest + rule.windowMs - now;
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(waitMs / 1000)) };
      }
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  /** Undo the most recent hit on this key. No-op if the key has none. */
  refund(key: string): void {
    const entry = this.entries.get(key);
    if (entry === undefined) return;
    entry.times.pop();
    if (entry.times.length === 0) this.entries.delete(key);
  }

  /** Remove keys whose newest timestamp is older than their longest window. */
  sweep(now: number): void {
    for (const [key, entry] of this.entries) {
      const newest = entry.times[entry.times.length - 1];
      if (newest === undefined || now - newest >= entry.longestMs) this.entries.delete(key);
    }
  }

  /** Make space for one new key: idle keys first, then least recently used. */
  private makeRoom(now: number): void {
    if (this.entries.size < this.maxKeys) return;
    this.sweep(now);
    while (this.entries.size >= this.maxKeys) {
      const oldest = this.entries.keys().next();
      if (oldest.done === true) break;
      this.entries.delete(oldest.value);
    }
  }
}
