/**
 * Tests for word-voice.ts (VOICE-9.1, 9.2, 9.5, 9.6). Property: P5.
 * Fake clock, fake fetch/decode/speech. No network, no real timers.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { Clock } from '../lib/clock.js';
import { voiceCustomWord, type VoiceOutcome, type WordVoiceDeps } from './word-voice.js';

class FakeClock implements Clock {
  now = 0;
  private nextId = 1;
  private readonly timers = new Map<number, { at: number; fn: () => void }>();
  setTimeout(fn: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.set(id, { at: this.now + ms, fn });
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  get pending(): number {
    return this.timers.size;
  }
  advanceTo(target: number): void {
    for (;;) {
      let bestId = -1;
      let bestAt = Infinity;
      for (const [id, t] of this.timers) {
        if (t.at <= target && t.at < bestAt) {
          bestAt = t.at;
          bestId = id;
        }
      }
      if (bestId === -1) break;
      const t = this.timers.get(bestId);
      this.timers.delete(bestId);
      this.now = Math.max(this.now, bestAt);
      t?.fn();
    }
    this.now = Math.max(this.now, target);
  }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

const BYTES = new ArrayBuffer(8);

type Rig = {
  deps: WordVoiceDeps;
  clock: FakeClock;
  log: { fetched: number; played: number; spoken: number; aborted: boolean; currentAtSound: boolean[] };
  resolveFetch: (value: ArrayBuffer | null | Error) => void;
};

function rig(opts: {
  decode?: boolean | 'throws';
  speech?: boolean;
  current?: () => boolean;
  immediate?: ArrayBuffer | null | 'throws';
} = {}): Rig {
  const clock = new FakeClock();
  const log = { fetched: 0, played: 0, spoken: 0, aborted: false, currentAtSound: [] as boolean[] };
  let resolveFetch: Rig['resolveFetch'] = () => undefined;
  const isCurrent = opts.current ?? ((): boolean => true);
  const deps: WordVoiceDeps = {
    fetchClip: (_word, signal) => {
      log.fetched += 1;
      signal.addEventListener('abort', () => {
        log.aborted = true;
      });
      if (opts.immediate !== undefined) {
        if (opts.immediate === 'throws') return Promise.reject(new Error('boom'));
        return Promise.resolve(opts.immediate);
      }
      return new Promise<ArrayBuffer | null>((resolve, reject) => {
        resolveFetch = (v) => (v instanceof Error ? reject(v) : resolve(v));
      });
    },
    decodeAndPlay: async () => {
      if (opts.decode === 'throws') throw new Error('decode');
      const ok = opts.decode !== false;
      if (ok) {
        log.played += 1;
        log.currentAtSound.push(isCurrent());
      }
      return ok;
    },
    speak: async () => {
      log.spoken += 1;
      log.currentAtSound.push(isCurrent());
    },
    hasSpeech: () => opts.speech !== false,
    isCurrent,
    clock,
    timeoutMs: 6000,
  };
  return { deps, clock, log, resolveFetch: (v) => resolveFetch(v) };
}

describe('voiceCustomWord', () => {
  it('the clip wins: no speech, the timer is cleared', async () => {
    const r = rig();
    const p = voiceCustomWord('ghost', r.deps);
    r.resolveFetch(BYTES);
    expect(await p).toBe('say');
    expect(r.log).toMatchObject({ fetched: 1, played: 1, spoken: 0 });
    expect(r.clock.pending).toBe(0);
  });

  it('fetch returns null: speech', async () => {
    const r = rig();
    const p = voiceCustomWord('ghost', r.deps);
    r.resolveFetch(null);
    expect(await p).toBe('speech');
    expect(r.log).toMatchObject({ played: 0, spoken: 1 });
    expect(r.clock.pending).toBe(0);
  });

  it('fetch throws: speech', async () => {
    const r = rig();
    const p = voiceCustomWord('ghost', r.deps);
    r.resolveFetch(new Error('network'));
    expect(await p).toBe('speech');
    expect(r.clock.pending).toBe(0);
  });

  it('the limit passes: speech, the request is aborted and a late clip is dropped', async () => {
    const r = rig();
    const p = voiceCustomWord('ghost', r.deps);
    r.clock.advanceTo(5_999);
    await flush();
    expect(r.log.spoken).toBe(0);
    r.clock.advanceTo(6_000);
    expect(await p).toBe('speech');
    expect(r.log.aborted).toBe(true);
    r.resolveFetch(BYTES); // arrives late
    await flush();
    expect(r.log).toMatchObject({ played: 0, spoken: 1 });
    expect(r.clock.pending).toBe(0);
  });

  it('decode fails or throws: speech', async () => {
    for (const decode of [false, 'throws'] as const) {
      const r = rig({ decode });
      const p = voiceCustomWord('ghost', r.deps);
      r.resolveFetch(BYTES);
      expect(await p).toBe('speech');
      expect(r.log.spoken).toBe(1);
    }
  });

  it('no browser voice: none', async () => {
    const r = rig({ speech: false });
    const p = voiceCustomWord('ghost', r.deps);
    r.resolveFetch(null);
    expect(await p).toBe('none');
    expect(r.log.spoken).toBe(0);
  });

  it('stale before the clip is played: nothing plays, no speech', async () => {
    let current = true;
    const r = rig({ current: () => current });
    const p = voiceCustomWord('ghost', r.deps);
    current = false;
    r.resolveFetch(BYTES);
    expect(await p).toBe('stale');
    expect(r.log).toMatchObject({ played: 0, spoken: 0 });
  });

  it('stale before the speech fallback: nothing plays', async () => {
    let current = true;
    const r = rig({ current: () => current });
    const p = voiceCustomWord('ghost', r.deps);
    current = false;
    r.resolveFetch(null);
    expect(await p).toBe('stale');
    expect(r.log).toMatchObject({ played: 0, spoken: 0 });
  });

  it('stale during decode (decode says no because the round moved on): no speech', async () => {
    let current = true;
    const r = rig({ current: () => current });
    r.deps.decodeAndPlay = async () => {
      current = false; // the round moved on while decoding; the engine drops the clip
      return false;
    };
    const p = voiceCustomWord('ghost', r.deps);
    r.resolveFetch(BYTES);
    expect(await p).toBe('stale');
    expect(r.log.spoken).toBe(0);
  });

  it('a word that is not a say word never fetches', async () => {
    for (const word of ["it's", 'x-ray', 'Cat', 'ca t', '', 'a'.repeat(21), 'shit']) {
      const r = rig();
      expect(await voiceCustomWord(word, r.deps)).toBe('speech');
      expect(r.log.fetched).toBe(0);
      expect(r.clock.pending).toBe(0);
    }
  });

  it('a fetch that settles at once works too', async () => {
    const r = rig({ immediate: BYTES });
    expect(await voiceCustomWord('ghost', r.deps)).toBe('say');
    expect(r.clock.pending).toBe(0);
    const t = rig({ immediate: 'throws' });
    expect(await voiceCustomWord('ghost', t.deps)).toBe('speech');
    expect(t.clock.pending).toBe(0);
  });
});

describe('voiceCustomWord — P5 fallback order', () => {
  const fetchKind = fc.constantFrom('ok', 'null', 'throws', 'never');

  it('holds for any scenario', async () => {
    await fc.assert(
      fc.asyncProperty(
        fetchKind,
        fc.integer({ min: 0, max: 9_000 }),
        fc.constantFrom<boolean | 'throws'>(true, false, 'throws'),
        fc.boolean(),
        fc.option(fc.integer({ min: 0, max: 9_000 }), { nil: null }),
        fc.constantFrom('ghost', "it's", 'Cat'),
        async (kind, fetchAt, decode, hasSpeech, flipAt, word) => {
          fc.pre(fetchAt !== 6_000 && flipAt !== 6_000 && flipAt !== fetchAt);
          const world = new FakeClock();
          const current = (): boolean => flipAt === null || world.now < flipAt;
          const r = rig({ decode, speech: hasSpeech, current });
          // Replace the clock so the voice timer and the world run on one timeline.
          const deps: WordVoiceDeps = { ...r.deps, clock: world };
          const sayWord = word === 'ghost';

          const p = voiceCustomWord(word, deps);
          const result: { value: VoiceOutcome | null } = { value: null };
          void p.then((o) => {
            result.value = o;
          });

          const events = new Set<number>([6_000, 9_001]);
          if (kind !== 'never') events.add(fetchAt);
          if (flipAt !== null) events.add(flipAt);
          for (const t of [...events].sort((a, b) => a - b)) {
            world.advanceTo(t);
            if (kind !== 'never' && t === fetchAt) {
              r.resolveFetch(kind === 'ok' ? BYTES : kind === 'null' ? null : new Error('x'));
            }
            await flush();
          }
          await flush();

          const outcome = result.value;
          expect(outcome).not.toBeNull();
          const { fetched, played, spoken, currentAtSound } = r.log;
          // (b) exactly one voice at most, never both
          expect(played + spoken).toBeLessThanOrEqual(1);
          // (d) a sound only starts for a request that is still current
          for (const c of currentAtSound) expect(c).toBe(true);
          if (outcome === 'stale') expect(played + spoken).toBe(0);
          // (e) the timer is always cleared
          expect(world.pending).toBe(0);
          // (f) a non-say word never fetches
          if (!sayWord) expect(fetched).toBe(0);
          // (c) a clip that arrives after the limit never plays
          const clipOnTime = kind === 'ok' && fetchAt < 6_000;
          if (sayWord && !clipOnTime) expect(played).toBe(0);
          // (a) speech only after a failure
          if (sayWord && clipOnTime && decode === true && (flipAt === null || flipAt > fetchAt)) {
            expect(outcome).toBe('say');
            expect(spoken).toBe(0);
          }
          if (outcome === 'speech') expect(played).toBe(0);
          if (outcome === 'say') expect(spoken).toBe(0);
          // never stale and never silent when nothing moved on and speech exists
          if (flipAt === null && hasSpeech) expect(outcome === 'say' || outcome === 'speech').toBe(true);
          if (flipAt === null && !hasSpeech && outcome !== 'say') expect(outcome).toBe('none');
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('voiceCustomWord — offline (PWA-7.5, P11)', () => {
  /** Count the timers the voice asks for. */
  function countTimers(r: Rig): { count: () => number } {
    let n = 0;
    const original = r.clock.setTimeout.bind(r.clock);
    r.clock.setTimeout = (fn, ms) => {
      n += 1;
      return original(fn, ms);
    };
    return { count: () => n };
  }

  it('goes straight to the browser voice: no request, no timer', async () => {
    const r = rig();
    const timers = countTimers(r);
    r.deps.isOffline = () => true;
    expect(await voiceCustomWord('ghost', r.deps)).toBe('speech');
    expect(r.log).toMatchObject({ fetched: 0, played: 0, spoken: 1 });
    expect(timers.count()).toBe(0);
    expect(r.clock.pending).toBe(0);
  });

  it('stale when the round moved on', async () => {
    const r = rig({ current: () => false });
    r.deps.isOffline = () => true;
    expect(await voiceCustomWord('ghost', r.deps)).toBe('stale');
    expect(r.log).toMatchObject({ fetched: 0, spoken: 0 });
  });

  it('none without a browser voice', async () => {
    const r = rig({ speech: false });
    r.deps.isOffline = () => true;
    expect(await voiceCustomWord('ghost', r.deps)).toBe('none');
    expect(r.log.fetched).toBe(0);
  });

  it('online again: the clip is requested as before', async () => {
    const r = rig();
    let offline = true;
    r.deps.isOffline = () => offline;
    expect(await voiceCustomWord('ghost', r.deps)).toBe('speech');
    offline = false;
    const p = voiceCustomWord('ghost', r.deps);
    r.resolveFetch(BYTES);
    expect(await p).toBe('say');
    expect(r.log.fetched).toBe(1);
  });

  it('isOffline false changes nothing', async () => {
    const r = rig();
    r.deps.isOffline = () => false;
    const p = voiceCustomWord('ghost', r.deps);
    r.resolveFetch(BYTES);
    expect(await p).toBe('say');
  });

  it('P11: for any word, voice and round state, offline never fetches or starts a timer', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom('ghost', "it's", 'Cat', 'x-ray'),
        fc.boolean(),
        fc.boolean(),
        async (word, hasSpeech, isCurrent) => {
          const r = rig({ speech: hasSpeech, current: () => isCurrent });
          const timers = countTimers(r);
          r.deps.isOffline = () => true;
          const outcome = await voiceCustomWord(word, r.deps);
          expect(r.log.fetched).toBe(0);
          expect(timers.count()).toBe(0);
          expect(outcome).toBe(!isCurrent ? 'stale' : hasSpeech ? 'speech' : 'none');
          expect(r.log.played + r.log.spoken).toBeLessThanOrEqual(1);
        },
      ),
      { numRuns: 60 },
    );
  });
});
