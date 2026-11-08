/**
 * Strike counter and temporary block.
 *
 * A strike is added for each caller-caused blocked call (invalid token, 400,
 * 413, 415, and layer 4 rejections for leaks, secrets, code, out-of-scope
 * text or a model refusal). When a key reaches its threshold inside the
 * window it is blocked for a fixed time. Keys starting with `ip:` use the IP
 * threshold; all other keys (`device:…`) use the device threshold.
 *
 * Memory is bounded like the rate limiter (SNAP-9.12): the same idle rule,
 * a call-driven sweep every 500 strikes, and a `maxKeys` cap that evicts idle
 * keys first and then the least recently used key.
 *
 * Refs: SNAP-9.3, SNAP-9.11, SNAP-9.12; design sections 3.4 and 3.5.
 */

import { SWEEP_EVERY_HITS } from './rate-limiter.js';

/** Strikes are counted inside a 10-minute window. */
export const STRIKE_WINDOW_MS = 10 * 60 * 1000;
/** A block lasts 15 minutes. */
export const BLOCK_MS = 15 * 60 * 1000;

export type StrikeOptions = {
  maxKeys: number;
  /** Strikes inside the window that block a device key. */
  deviceThreshold: number;
  /** Strikes inside the window that block an IP key. */
  ipThreshold: number;
  windowMs?: number;
  blockMs?: number;
};

type Entry = {
  /** Ascending timestamps of strikes since the last block; fewer than the threshold. */
  strikes: number[];
  /** 0 when never blocked. */
  blockedUntil: number;
};

export class StrikeBlocker {
  /** Map order = recency order: first key is the least recently used. */
  private readonly entries = new Map<string, Entry>();
  private readonly maxKeys: number;
  private readonly deviceThreshold: number;
  private readonly ipThreshold: number;
  private readonly windowMs: number;
  private readonly blockMs: number;
  private calls = 0;

  constructor(opts: StrikeOptions) {
    this.maxKeys = Math.max(1, Math.floor(opts.maxKeys));
    this.deviceThreshold = Math.max(1, Math.floor(opts.deviceThreshold));
    this.ipThreshold = Math.max(1, Math.floor(opts.ipThreshold));
    this.windowMs = opts.windowMs ?? STRIKE_WINDOW_MS;
    this.blockMs = opts.blockMs ?? BLOCK_MS;
  }

  /** Number of keys currently stored. */
  get size(): number {
    return this.entries.size;
  }

  /** Add one strike. Blocks the key when it reaches its threshold. */
  strike(key: string, now: number): void {
    this.calls += 1;
    if (this.calls % SWEEP_EVERY_HITS === 0) this.sweep(now);

    let entry = this.entries.get(key);
    if (entry === undefined) {
      this.makeRoom(now);
      entry = { strikes: [], blockedUntil: 0 };
    } else {
      // Re-insert below so this key becomes the most recently used.
      this.entries.delete(key);
    }

    entry.strikes = entry.strikes.filter((t) => now - t < this.windowMs);
    entry.strikes.push(now);
    if (entry.strikes.length >= this.thresholdFor(key)) {
      entry.blockedUntil = Math.max(entry.blockedUntil, now + this.blockMs);
      entry.strikes = [];
    }
    this.entries.set(key, entry);
  }

  /** Whole seconds until the block ends (at least 1), or 0 when not blocked. */
  blockRemainingSec(key: string, now: number): number {
    const entry = this.entries.get(key);
    if (entry === undefined || now >= entry.blockedUntil) return 0;
    return Math.max(1, Math.ceil((entry.blockedUntil - now) / 1000));
  }

  isBlocked(key: string, now: number): boolean {
    return this.blockRemainingSec(key, now) > 0;
  }

  /** Remove idle keys: no strike inside the window and no active block. */
  sweep(now: number): void {
    for (const [key, entry] of this.entries) {
      if (this.isIdle(entry, now)) this.entries.delete(key);
    }
  }

  private isIdle(entry: Entry, now: number): boolean {
    if (now < entry.blockedUntil) return false;
    const newest = entry.strikes[entry.strikes.length - 1];
    return newest === undefined || now - newest >= this.windowMs;
  }

  private thresholdFor(key: string): number {
    return key.startsWith('ip:') ? this.ipThreshold : this.deviceThreshold;
  }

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
