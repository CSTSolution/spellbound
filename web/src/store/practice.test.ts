/**
 * Tests for web/src/store/practice.ts (the practice engine).
 *
 * Properties P12 (engine part) and P14 from
 * .kiro/specs/practice-engine/design.md section 8.
 * Memory store, a hand-made clock for the 500 ms limit, a fake `now`, seeded
 * random. No network, no real timers, no Math.random.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { createPracticeEngine, type PracticeEngine } from './practice.js';
import { createMemoryCardStore, type CardStore } from '../lib/card-store.js';
import type { Clock } from '../lib/clock.js';
import type { SrsCard } from '../../../shared/types/index.js';
import { DAY_MS } from '../../../shared/logic/srs.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const START = 1_700_000_000_000;

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A clock whose timers only fire when the test calls `advance`. */
function makeClock(): Clock & { advance(ms: number): void } {
  let t = 0;
  let nextId = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    setTimeout(fn, ms) {
      nextId += 1;
      timers.set(nextId, { at: t + ms, fn });
      return nextId;
    },
    clearTimeout(handle) {
      timers.delete(handle as number);
    },
    advance(ms) {
      t += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= t) {
          timers.delete(id);
          timer.fn();
        }
      }
    },
  };
}

/** Let pending promise callbacks run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function makeCard(packId: string, word: string, over: Partial<SrsCard> = {}): SrsCard {
  return { packId, word, intervalDays: 1, easeFactor: 2.5, dueAt: START + DAY_MS, streak: 1, ...over };
}

type Rig = {
  engine: PracticeEngine;
  store: CardStore;
  clock: ReturnType<typeof makeClock>;
  setNow(t: number): void;
};

function makeRig(opts: { store?: CardStore; random?: () => number; loadTimeoutMs?: number } = {}): Rig {
  const store = opts.store ?? createMemoryCardStore();
  const clock = makeClock();
  let now = START;
  const engine = createPracticeEngine({
    store,
    clock,
    now: () => now,
    random: opts.random ?? (() => 0),
    ...(opts.loadTimeoutMs !== undefined ? { loadTimeoutMs: opts.loadTimeoutMs } : {}),
  });
  return {
    engine,
    store,
    clock,
    setNow(t) {
      now = t;
    },
  };
}

const SIX = ['w0', 'w1', 'w2', 'w3', 'w4', 'w5'];

// ---------------------------------------------------------------------------
// Basic flow
// ---------------------------------------------------------------------------

describe('practice engine — basic flow', () => {
  it('a new word answered correctly gets a card with interval 1', async () => {
    const { engine, store } = makeRig();
    await engine.loadPack('p');
    const w = engine.next(SIX, null);
    expect(w).toBe('w0');
    engine.record('w0', 'correct');
    const cards = await store.loadPack('p');
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      packId: 'p',
      word: 'w0',
      intervalDays: 1,
      streak: 1,
      dueAt: START + DAY_MS,
    });
  });

  it('a missed word gets lastMissedAt = now and streak 0', async () => {
    const { engine, store, setNow } = makeRig();
    await engine.loadPack('p');
    engine.next(SIX, null);
    setNow(START + 5000);
    engine.record('w0', 'missed');
    const [c] = await store.loadPack('p');
    expect(c).toMatchObject({ word: 'w0', intervalDays: 1, streak: 0, lastMissedAt: START + 5000 });
  });

  it('a missed word comes back within 5 picks (pack of 6)', async () => {
    const { engine } = makeRig({ random: seeded(3) });
    await engine.loadPack('p');
    const first = engine.next(SIX, null);
    expect(first).not.toBeNull();
    if (first === null) return;
    engine.record(first, 'missed');
    let last: string = first;
    let back = 0;
    for (let i = 1; i <= 5 && back === 0; i++) {
      const w = engine.next(SIX, last);
      if (w === null) throw new Error('unexpected null');
      if (w === first) back = i;
      engine.record(w, 'correct');
      last = w;
    }
    expect(back).toBeGreaterThanOrEqual(3); // gap of 2 to 4 other words
    expect(back).toBeLessThanOrEqual(5);
  });

  it('uses the pack size of the last next call for the gap (pack of 3 returns after 2 other words)', async () => {
    const { engine } = makeRig({ random: () => 0.999999 }); // gap 4, cut to 2 by the pack size
    await engine.loadPack('p');
    const words = ['a', 'b', 'c'];
    const first = engine.next(words, null);
    if (first === null) throw new Error('unexpected null');
    engine.record(first, 'missed');
    const second = engine.next(words, first);
    if (second === null) throw new Error('unexpected null');
    engine.record(second, 'correct');
    const third = engine.next(words, second);
    if (third === null) throw new Error('unexpected null');
    engine.record(third, 'correct');
    expect(engine.next(words, third)).toBe(first);
  });

  it('an empty list gives null without throwing; record afterwards does nothing', async () => {
    const { engine, store } = makeRig();
    await engine.loadPack('p');
    expect(engine.next([], null)).toBeNull();
    expect(() => engine.record('x', 'correct')).not.toThrow();
    expect(await store.loadPack('p')).toEqual([]);
  });

  it('next works before any loadPack (no cards) and record is ignored', () => {
    const { engine } = makeRig();
    expect(engine.next(SIX, null)).toBe('w0');
    expect(() => engine.record('w0', 'correct')).not.toThrow();
  });

  it('record ignores a word that was not the last pick, and a repeated result', async () => {
    const { engine, store } = makeRig();
    await engine.loadPack('p');
    engine.next(SIX, null); // w0
    engine.record('w3', 'correct'); // not the last pick
    expect(await store.loadPack('p')).toEqual([]);
    engine.record('w0', 'correct');
    engine.record('w0', 'missed'); // repeated event for the same pick
    const [c] = await store.loadPack('p');
    expect(c?.streak).toBe(1);
    expect(c?.lastMissedAt).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

describe('practice engine — loadPack', () => {
  it('fills the cards: a card that is due beats a never-seen word', async () => {
    const store = createMemoryCardStore();
    await store.saveCard(makeCard('p', 'w4', { dueAt: START - DAY_MS }));
    const { engine } = makeRig({ store });
    await engine.loadPack('p');
    expect(engine.next(SIX, null)).toBe('w4');
  });

  it('only keeps cards of the requested pack', async () => {
    const store: CardStore = {
      loadPack: () => Promise.resolve([makeCard('other', 'w4', { dueAt: 0 })]),
      saveCard: () => Promise.resolve(),
      deletePack: () => Promise.resolve(),
    };
    const { engine } = makeRig({ store });
    await engine.loadPack('p');
    expect(engine.next(SIX, null)).toBe('w0');
  });

  it('a load slower than the limit gives no cards, and play works', async () => {
    const d = deferred<SrsCard[]>();
    const store: CardStore = { ...createMemoryCardStore(), loadPack: () => d.promise };
    const { engine, clock } = makeRig({ store });
    let settled = false;
    const p = engine.loadPack('p').then(() => {
      settled = true;
    });
    clock.advance(499);
    await flush();
    expect(settled).toBe(false);
    clock.advance(1);
    await p;
    expect(settled).toBe(true);
    expect(engine.next(SIX, null)).toBe('w0');

    // The late result is ignored.
    d.resolve([makeCard('p', 'w4', { dueAt: 0 })]);
    await flush();
    engine.record('w0', 'correct');
    expect(engine.next(SIX, 'w0')).toBe('w1');
  });

  it('a store that rejects or throws gives no cards and does not reject', async () => {
    const rejecting: CardStore = { ...createMemoryCardStore(), loadPack: () => Promise.reject(new Error('x')) };
    const throwing: CardStore = {
      ...createMemoryCardStore(),
      loadPack: () => {
        throw new Error('x');
      },
    };
    for (const store of [rejecting, throwing]) {
      const { engine } = makeRig({ store });
      await expect(engine.loadPack('p')).resolves.toBeUndefined();
      expect(engine.next(SIX, null)).toBe('w0');
    }
  });

  it('loadPack resets the session: an old return is gone', async () => {
    const { engine } = makeRig();
    await engine.loadPack('p');
    const w = engine.next(SIX, null);
    if (w === null) throw new Error('unexpected null');
    engine.record(w, 'missed');
    await engine.loadPack('q');
    // Nothing is due in pack q; the first pick is the first new word again.
    expect(engine.next(SIX, null)).toBe('w0');
  });
});

// ---------------------------------------------------------------------------
// Stale results, delete, failing writes
// ---------------------------------------------------------------------------

describe('practice engine — stale events, delete and failing writes', () => {
  it('a result that arrives after a pack change is ignored', async () => {
    const { engine, store } = makeRig();
    await engine.loadPack('A');
    engine.next(SIX, null);
    await engine.loadPack('B');
    engine.record('w0', 'correct');
    expect(await store.loadPack('A')).toEqual([]);
    expect(await store.loadPack('B')).toEqual([]);
  });

  it('deletePack of the current pack removes its cards and clears the state', async () => {
    const { engine, store } = makeRig();
    await engine.loadPack('p');
    engine.next(SIX, null);
    engine.record('w0', 'correct');
    expect(await store.loadPack('p')).toHaveLength(1);

    engine.next(SIX, 'w0'); // w1 is now the pending pick
    engine.deletePack('p');
    expect(await store.loadPack('p')).toEqual([]);
    engine.record('w1', 'correct'); // pending pick was cleared
    expect(await store.loadPack('p')).toEqual([]);
  });

  it('deletePack of another pack keeps the current one', async () => {
    const { engine, store } = makeRig();
    await engine.loadPack('p');
    await store.saveCard(makeCard('other', 'x'));
    engine.next(SIX, null);
    engine.deletePack('other');
    expect(await store.loadPack('other')).toEqual([]);
    engine.record('w0', 'correct');
    expect(await store.loadPack('p')).toHaveLength(1);
  });

  it('a delete that rejects or throws does not break anything', async () => {
    const base = createMemoryCardStore();
    const rejecting: CardStore = { ...base, deletePack: () => Promise.reject(new Error('x')) };
    const throwing: CardStore = {
      ...base,
      deletePack: () => {
        throw new Error('x');
      },
    };
    for (const store of [rejecting, throwing]) {
      const { engine } = makeRig({ store });
      await engine.loadPack('p');
      expect(() => engine.deletePack('p')).not.toThrow();
      await flush();
    }
  });

  it('a write that rejects or throws does not break record; the card is still used this session', async () => {
    const base = createMemoryCardStore();
    const rejecting: CardStore = { ...base, saveCard: () => Promise.reject(new Error('x')) };
    const throwing: CardStore = {
      ...base,
      saveCard: () => {
        throw new Error('quota');
      },
    };
    for (const store of [rejecting, throwing]) {
      const { engine } = makeRig({ store });
      await engine.loadPack('p');
      engine.next(SIX, null);
      expect(() => engine.record('w0', 'missed')).not.toThrow();
      await flush();
      // w0 was missed, so it is the only card, and it comes back as a return.
      let last = 'w0';
      let back = false;
      for (let i = 0; i < 5 && !back; i++) {
        const w = engine.next(SIX, last);
        if (w === null) throw new Error('unexpected null');
        back = w === 'w0';
        engine.record(w, 'correct');
        last = w;
      }
      expect(back).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// P12 (engine part): a failing store never blocks play
// ---------------------------------------------------------------------------

type Mode = 'ok' | 'reject' | 'throw' | 'hang';

function flakyStore(pattern: readonly Mode[], inner: CardStore): CardStore {
  let i = 0;
  const wrap = <T>(op: () => Promise<T>): Promise<T> => {
    const m = pattern[i++ % pattern.length] ?? 'ok';
    if (m === 'throw') throw new Error('flaky');
    if (m === 'reject') return Promise.reject(new Error('flaky'));
    if (m === 'hang') return new Promise<T>(() => undefined);
    return op();
  };
  return {
    loadPack: (id) => wrap(() => inner.loadPack(id)),
    saveCard: (card) => wrap(() => inner.saveCard(card)),
    deletePack: (id) => wrap(() => inner.deletePack(id)),
  };
}

describe('practice engine — properties', () => {
  type Op =
    | { kind: 'load'; pack: 'A' | 'B' }
    | { kind: 'next'; pack: 'A' | 'B'; empty: boolean }
    | { kind: 'record'; missed: boolean; stale: boolean }
    | { kind: 'delete'; pack: 'A' | 'B' };

  const opArb: fc.Arbitrary<Op> = fc.oneof(
    fc.record({ kind: fc.constant('load' as const), pack: fc.constantFrom('A' as const, 'B' as const) }),
    fc.record({
      kind: fc.constant('next' as const),
      pack: fc.constantFrom('A' as const, 'B' as const),
      empty: fc.boolean(),
    }),
    fc.record({ kind: fc.constant('record' as const), missed: fc.boolean(), stale: fc.boolean() }),
    fc.record({ kind: fc.constant('delete' as const), pack: fc.constantFrom('A' as const, 'B' as const) }),
  );

  it('P12: no call throws or rejects, loadPack resolves, next returns a pack word', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom<Mode>('ok', 'reject', 'throw', 'hang'), { minLength: 1, maxLength: 12 }),
        fc.array(opArb, { minLength: 1, maxLength: 40 }),
        fc.integer({ min: 0, max: 0xffffffff }),
        async (pattern, ops, seed) => {
          const { engine, clock } = makeRig({
            store: flakyStore(pattern, createMemoryCardStore()),
            random: seeded(seed),
          });
          let lastWord: string | null = null;
          let lastPicked: string | null = null;
          for (const op of ops) {
            if (op.kind === 'load') {
              const p = engine.loadPack(op.pack);
              clock.advance(500);
              await expect(p).resolves.toBeUndefined();
              lastWord = null;
              lastPicked = null;
            } else if (op.kind === 'next') {
              const words = op.empty ? [] : SIX;
              const w = engine.next(words, lastWord);
              if (op.empty) expect(w).toBeNull();
              else expect(SIX).toContain(w);
              lastWord = w;
              lastPicked = w;
            } else if (op.kind === 'record') {
              const word = op.stale ? 'unknown-word' : (lastPicked ?? 'w0');
              expect(() => engine.record(word, op.missed ? 'missed' : 'correct')).not.toThrow();
            } else {
              expect(() => engine.deletePack(op.pack)).not.toThrow();
            }
          }
          await flush();
        },
      ),
    );
  });

  it('P14: stale results are ignored (late record, late load)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.boolean(), // does the slow load of A arrive before loadPack(B)?
        fc.boolean(), // is a stale record for A's word sent after loadPack(B)?
        async (aFirst, staleRecord) => {
          const memory = createMemoryCardStore();
          const dA = deferred<SrsCard[]>();
          const store: CardStore = {
            ...memory,
            loadPack: (id) => (id === 'A' ? dA.promise : memory.loadPack(id)),
          };
          const { engine, clock } = makeRig({ store, random: () => 0.999999 });
          const lateCard = makeCard('A', 'x', { dueAt: 0 });

          const pA = engine.loadPack('A');
          const wordA = engine.next(['x', 'y', 'z'], null); // the pick that a late record would refer to
          if (aFirst) {
            dA.resolve([lateCard]);
            await pA;
          }
          const pB = engine.loadPack('B');
          if (!aFirst) dA.resolve([lateCard]); // arrives after the pack change
          if (staleRecord && wordA !== null) engine.record(wordA, 'correct');
          await pB;
          clock.advance(500);
          await flush();
          await pA;

          // No card of A was created or changed by the late record.
          expect(await memory.loadPack('A')).toEqual([]);
          expect(await memory.loadPack('B')).toEqual([]);
          // The late load of A did not fill B's cards: x (a card due long ago) would win otherwise.
          expect(engine.next(['x', 'y', 'z'], null)).toBe('z');
        },
      ),
    );
  });
});
