import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { createScheduler, WorkerFailure, type Clock, type ScheduleResult, type SynthRun } from './scheduler.js';
import { createSynthCap } from './synth-cap.js';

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
  advance(ms: number): void {
    const target = this.now + ms;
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
    this.now = target;
  }
}

type Call = {
  word: string;
  active: boolean;
  resolve: (b: Uint8Array) => void;
  reject: (e: unknown) => void;
};

function rig(opts: { cap?: () => boolean; maxQueue?: number } = {}) {
  const clock = new FakeClock();
  const calls: Call[] = [];
  let active = 0;
  let maxActive = 0;
  const run: SynthRun = (word, signal) =>
    new Promise<Uint8Array>((resolve, reject) => {
      const call: Call = {
        word,
        active: true,
        resolve: (b) => {
          if (call.active) {
            call.active = false;
            active -= 1;
          }
          resolve(b);
        },
        reject: (e) => {
          if (call.active) {
            call.active = false;
            active -= 1;
          }
          reject(e);
        },
      };
      active += 1;
      maxActive = Math.max(maxActive, active);
      calls.push(call);
      signal.addEventListener('abort', () => {
        if (call.active) {
          call.active = false;
          active -= 1;
        }
      });
    });
  const sched = createScheduler({
    run,
    reserveSynth: opts.cap ?? (() => true),
    maxQueue: opts.maxQueue ?? 5,
    queueWaitMs: 10_000,
    callTimeoutMs: 10_000,
    clock,
  });
  return { clock, calls, sched, maxActive: () => maxActive };
}

const BYTES = Uint8Array.from([0xff, 0xfb, 1]);
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

describe('scheduler', () => {
  it('runs one word', async () => {
    const { sched, calls } = rig();
    const p = sched.request('cat');
    expect(calls).toHaveLength(1);
    expect(sched.running).toBe(true);
    calls[0]?.resolve(BYTES);
    expect(await p).toEqual({ kind: 'ok', bytes: BYTES, shared: false });
    expect(sched.running).toBe(false);
    expect(sched.queued).toBe(0);
  });

  it('shares one call for the same word', async () => {
    const { sched, calls } = rig();
    const a = sched.request('cat');
    const b = sched.request('cat');
    const c = sched.request('cat');
    expect(calls).toHaveLength(1);
    calls[0]?.resolve(BYTES);
    expect(await a).toMatchObject({ kind: 'ok', shared: false });
    expect(await b).toMatchObject({ kind: 'ok', shared: true });
    expect(await c).toMatchObject({ kind: 'ok', shared: true });
    expect(calls).toHaveLength(1);
  });

  it('a waiting word is joined too, and uses no queue slot', async () => {
    const { sched, calls } = rig();
    void sched.request('cat');
    const w1 = sched.request('dog');
    const w2 = sched.request('dog');
    expect(sched.queued).toBe(1);
    calls[0]?.resolve(BYTES);
    await flush();
    expect(calls).toHaveLength(2);
    calls[1]?.resolve(BYTES);
    expect(await w1).toMatchObject({ kind: 'ok', shared: false });
    expect(await w2).toMatchObject({ kind: 'ok', shared: true });
  });

  it('the queue holds 5 distinct words; the 7th word is queue_full', async () => {
    const { sched, calls } = rig();
    const words = ['aa', 'bb', 'cc', 'dd', 'ee', 'ff'];
    for (const w of words) void sched.request(w);
    expect(sched.queued).toBe(5);
    expect(await sched.request('gg')).toEqual({ kind: 'queue_full' });
    expect(calls).toHaveLength(1);
  });

  it('a queued word times out after 10 s of waiting (queue_timeout)', async () => {
    const { sched, clock, calls } = rig();
    void sched.request('cat');
    void sched.request('dog');
    const p = sched.request('fox');
    clock.advance(9_999);
    expect(sched.queued).toBe(2);
    clock.advance(1); // cat times out, dog starts, fox has waited 10 s
    expect(await p).toEqual({ kind: 'queue_timeout' });
    expect(sched.queued).toBe(0);
    expect(calls.map((c) => c.word)).toEqual(['cat', 'dog']);
  });

  it('queue wait counts from arrival, not from the first word', async () => {
    const { sched, clock, calls } = rig();
    void sched.request('cat');
    clock.advance(5_000);
    const p = sched.request('dog'); // waits from t=5s
    clock.advance(4_999);
    expect(sched.queued).toBe(1);
    clock.advance(1); // cat times out at 10s, dog starts
    expect(calls).toHaveLength(2);
    expect(sched.queued).toBe(0);
    calls[1]?.resolve(BYTES);
    expect(await p).toMatchObject({ kind: 'ok' });
  });

  it('a worker call times out after 10 s and the next word starts', async () => {
    const { sched, clock, calls } = rig();
    const a = sched.request('cat');
    const b = sched.request('dog');
    clock.advance(10_000);
    expect(await a).toEqual({ kind: 'failed', reason: 'timeout' });
    expect(calls[0]?.active).toBe(false);
    expect(calls).toHaveLength(2);
    calls[1]?.resolve(BYTES);
    expect(await b).toMatchObject({ kind: 'ok' });
  });

  it('maps a throw to failed with its reason', async () => {
    const { sched, calls } = rig();
    const a = sched.request('cat');
    calls[0]?.reject(new WorkerFailure('status'));
    expect(await a).toEqual({ kind: 'failed', reason: 'status' });
    const b = sched.request('dog');
    calls[1]?.reject(new Error('secret detail'));
    expect(await b).toEqual({ kind: 'failed', reason: 'unreachable' });
  });

  it('a run that throws at once is failed', async () => {
    const clock = new FakeClock();
    const s = createScheduler({
      run: () => {
        throw new Error('boom');
      },
      reserveSynth: () => true,
      maxQueue: 5,
      queueWaitMs: 10_000,
      callTimeoutMs: 10_000,
      clock,
    });
    expect(await s.request('cat')).toEqual({ kind: 'failed', reason: 'unreachable' });
    expect(s.running).toBe(false);
    expect(clock.pending).toBe(0);
  });

  it('synth_cap for the running word and for the waiting ones', async () => {
    const { sched, calls } = rig({ cap: () => false });
    const a = sched.request('cat');
    expect(await a).toEqual({ kind: 'synth_cap' });
    expect(calls).toHaveLength(0);

    let allowed = true;
    const r2 = rig({
      cap: () => {
        const v = allowed;
        allowed = false;
        return v;
      },
    });
    const first = r2.sched.request('cat');
    const second = r2.sched.request('dog');
    const third = r2.sched.request('fox');
    r2.calls[0]?.resolve(BYTES);
    expect(await first).toMatchObject({ kind: 'ok' });
    expect(await second).toEqual({ kind: 'synth_cap' });
    expect(await third).toEqual({ kind: 'synth_cap' });
    expect(r2.calls).toHaveLength(1);
  });

  it('is clean after each outcome', async () => {
    const { sched, clock, calls } = rig();
    const a = sched.request('cat');
    calls[0]?.resolve(BYTES);
    await a;
    expect(sched.running).toBe(false);
    expect(sched.queued).toBe(0);
    expect(clock.pending).toBe(0);
    const b = sched.request('cat'); // not shared any more: a new call
    expect(calls).toHaveLength(2);
    calls[1]?.resolve(BYTES);
    expect(await b).toMatchObject({ shared: false });
  });
});

describe('scheduler — P3 in-flight and queue', () => {
  type Op =
    | { t: 'req'; w: string }
    | { t: 'done' }
    | { t: 'fail' }
    | { t: 'adv'; ms: number };
  const opArb: fc.Arbitrary<Op> = fc.oneof(
    fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h').map((w): Op => ({ t: 'req', w })),
    fc.constant<Op>({ t: 'done' }),
    fc.constant<Op>({ t: 'fail' }),
    fc.constantFrom(1, 500, 4_000, 10_000, 12_000).map((ms): Op => ({ t: 'adv', ms })),
  );

  it('holds for any interleaving', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { maxLength: 40 }), async (ops) => {
        const { sched, clock, calls, maxActive } = rig();
        const results: Array<ScheduleResult | undefined> = [];
        const accepted: number[] = [];
        for (const op of ops) {
          if (op.t === 'req') {
            const callsBefore = calls.length;
            const queuedBefore = sched.queued;
            const idx = results.length;
            results.push(undefined);
            void sched.request(op.w).then((r) => {
              expect(results[idx]).toBeUndefined(); // resolves exactly once
              results[idx] = r;
            });
            accepted.push(idx);
            await flush();
            if (results[idx]?.kind === 'queue_full') expect(calls.length).toBe(callsBefore);
            expect(sched.queued).toBeLessThanOrEqual(5);
            void queuedBefore;
          } else if (op.t === 'done') {
            calls.find((c) => c.active)?.resolve(BYTES);
          } else if (op.t === 'fail') {
            calls.find((c) => c.active)?.reject(new WorkerFailure('status'));
          } else {
            clock.advance(op.ms);
          }
          await flush();
          expect(sched.queued).toBeLessThanOrEqual(5);
        }
        // drain
        for (let i = 0; i < 60; i += 1) {
          calls.find((c) => c.active)?.resolve(BYTES);
          clock.advance(10_001);
          await flush();
        }
        expect(maxActive()).toBeLessThanOrEqual(1);
        for (const idx of accepted) expect(results[idx]).toBeDefined();
        expect(sched.running).toBe(false);
        expect(sched.queued).toBe(0);
      }),
      { numRuns: 150 },
    );
  });

  it('N requests for one word make one call and N-1 shared results', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 12 }), async (n) => {
        const { sched, calls } = rig();
        const ps = Array.from({ length: n }, () => sched.request('same'));
        expect(calls).toHaveLength(1);
        calls[0]?.resolve(BYTES);
        const rs = await Promise.all(ps);
        expect(rs.filter((r) => r.kind === 'ok' && r.shared)).toHaveLength(n - 1);
        expect(rs.filter((r) => r.kind === 'ok' && !r.shared)).toHaveLength(1);
      }),
    );
  });
});

describe('scheduler + cap — P4', () => {
  it('worker calls started in a day never exceed the cap', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 6 }),
        fc.array(fc.constantFrom('a', 'b', 'c', 'd', 'e', 'f', 'g'), { maxLength: 40 }),
        async (limit, words) => {
          const clock = { now: Date.UTC(2026, 9, 30, 12) };
          const cap = createSynthCap(limit, () => clock.now);
          const { sched, calls } = rigWithCap(() => cap.reserve());
          for (const w of words) {
            void sched.request(w);
            await flush();
            // finish whatever runs, so the next request can start another call
            calls.find((c) => c.active)?.resolve(BYTES);
            await flush();
          }
          expect(calls.length).toBeLessThanOrEqual(limit);
          expect(cap.used).toBeLessThanOrEqual(limit);
        },
      ),
    );
  });
});

function rigWithCap(reserve: () => boolean) {
  return rig({ cap: reserve });
}

describe('synth cap', () => {
  const day = Date.UTC(2026, 9, 30, 23, 59, 59);

  it('cap 1 allows exactly one call', () => {
    const cap = createSynthCap(1, () => day);
    expect(cap.reserve()).toBe(true);
    expect(cap.reserve()).toBe(false);
    expect(cap.used).toBe(1);
  });

  it('never goes over the cap and resets on the next UTC day, not before', () => {
    const clock = { now: day };
    const cap = createSynthCap(3, () => clock.now);
    expect([cap.reserve(), cap.reserve(), cap.reserve(), cap.reserve()]).toEqual([true, true, true, false]);
    clock.now = day + 500; // still the same UTC day
    expect(cap.reserve()).toBe(false);
    clock.now = day + 1_000; // midnight UTC
    expect(cap.used).toBe(0);
    expect(cap.reserve()).toBe(true);
    expect(cap.used).toBe(1);
  });

  it('P4: reserve succeeds exactly min(calls, limit) times per day', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 0, max: 60 }), (limit, calls) => {
        const cap = createSynthCap(limit, () => day - 5_000);
        let ok = 0;
        for (let i = 0; i < calls; i += 1) if (cap.reserve()) ok += 1;
        expect(ok).toBe(Math.min(limit, calls));
        expect(cap.used).toBe(ok);
      }),
    );
  });
});
