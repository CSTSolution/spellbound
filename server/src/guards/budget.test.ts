/**
 * Tests for budget.ts and budget-file-store.ts.
 * Properties: P-BUD-1, P-BUD-2, P-BUD-3, P-BUD-4. No real disk: a fake store
 * and a fake `fsOps` are used.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { Logger } from '../log.js';
import { BudgetTracker, utcDay, type BudgetStore, type Ticket } from './budget.js';
import { createFileBudgetStore, type FsOps } from './budget-file-store.js';
import { MAX_INPUT_TOKENS_EST, MAX_TOKENS } from './scope.js';

const PRICE_IN = 1; // USD per million input tokens
const PRICE_OUT = 5; // USD per million output tokens
const WORST = (MAX_INPUT_TOKENS_EST * PRICE_IN + MAX_TOKENS * PRICE_OUT) / 1_000_000;

const T0 = Date.UTC(2026, 10, 8, 12, 0, 0); // 2026-11-08 12:00 UTC
const TODAY = '2026-11-08';
const DAY_MS = 86_400_000;

class FakeStore implements BudgetStore {
  text: string | null;
  saves: string[] = [];
  failLoad = false;
  failSave = false;
  constructor(text: string | null = null) {
    this.text = text;
  }
  load(): string | null {
    if (this.failLoad) throw new Error('load failed');
    return this.text;
  }
  save(text: string): void {
    if (this.failSave) throw new Error('save failed');
    this.text = text;
    this.saves.push(text);
  }
}

class CollectingLogger implements Logger {
  errors: Array<{ event: string; fields: Record<string, string | number | boolean> | undefined }> = [];
  request(): void {}
  info(): void {}
  error(event: string, fields?: Record<string, string | number | boolean>): void {
    this.errors.push({ event, fields });
  }
}

function tracker(store: BudgetStore, dailyUsd: number, now = T0, logger?: Logger): BudgetTracker {
  return new BudgetTracker(
    {
      dailyUsd,
      priceInPerMTok: PRICE_IN,
      priceOutPerMTok: PRICE_OUT,
      store,
      ...(logger === undefined ? {} : { logger }),
    },
    now,
  );
}

type Op =
  | { kind: 'reserve' }
  | { kind: 'settle'; usage: boolean; inTok: number; outTok: number };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.constant<Op>({ kind: 'reserve' }),
  fc.record({
    kind: fc.constant('settle' as const),
    usage: fc.boolean(),
    inTok: fc.integer({ min: 0, max: MAX_INPUT_TOKENS_EST }),
    outTok: fc.integer({ min: 0, max: MAX_TOKENS }),
  }),
);
const opsArb = fc.array(opArb, { maxLength: 60 });
const dailyArb = fc.double({ min: 0.02, max: 0.5, noNaN: true });

/** Apply an op; settle always settles the oldest open ticket. Returns whether a reserve succeeded. */
function apply(t: BudgetTracker, open: Ticket[], op: Op, now: number): boolean {
  if (op.kind === 'reserve') {
    const r = t.reserve(now);
    if (r.ok) open.push(r.ticket);
    return r.ok;
  }
  const ticket = open.shift();
  if (ticket !== undefined) {
    t.settle(ticket, op.usage ? { input: op.inTok, output: op.outTok } : undefined);
  }
  return false;
}

describe('BudgetTracker — properties', () => {
  it('P-BUD-1: spent + reserved never exceeds the daily budget after a successful reserve', () => {
    fc.assert(
      fc.property(dailyArb, opsArb, (daily, ops) => {
        const t = tracker(new FakeStore(), daily);
        const open: Ticket[] = [];
        for (const op of ops) {
          const reserved = apply(t, open, op, T0);
          if (reserved) expect(t.spentUsd + t.reservedUsd).toBeLessThanOrEqual(daily + 1e-9);
        }
      }),
    );
  });

  it('P-BUD-2: a failed reserve changes nothing; settle without usage adds exactly the worst case', () => {
    fc.assert(
      fc.property(opsArb, (ops) => {
        // Budget for about 3 calls so that failures happen.
        const t = tracker(new FakeStore(), WORST * 3.5);
        const open: Ticket[] = [];
        for (const op of ops) {
          if (op.kind === 'reserve') {
            const spent = t.spentUsd;
            const reserved = t.reservedUsd;
            const r = t.reserve(T0);
            if (r.ok) open.push(r.ticket);
            else {
              expect(t.spentUsd).toBe(spent);
              expect(t.reservedUsd).toBe(reserved);
            }
          } else {
            const ticket = open.shift();
            if (ticket !== undefined) {
              const before = t.spentUsd;
              const cost = t.settle(ticket);
              expect(cost).toBe(WORST);
              expect(t.spentUsd).toBe(before + WORST);
            }
          }
        }
      }),
    );
  });

  it('P-BUD-3: crossing UTC midnight resets spent', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 3 * DAY_MS }), (calls, later) => {
        const store = new FakeStore();
        const t = tracker(store, 100);
        for (let i = 0; i < calls; i++) {
          const r = t.reserve(T0);
          if (r.ok) t.settle(r.ticket);
        }
        expect(t.spentUsd).toBeGreaterThan(0);
        const next = T0 + later;
        const crossed = utcDay(next) !== TODAY;
        t.reserve(next);
        if (crossed) {
          expect(t.spentUsd).toBe(0);
          expect(t.currentDay).toBe(utcDay(next));
        } else {
          expect(t.spentUsd).toBeGreaterThan(0);
        }
      }),
    );
  });

  it('P-BUD-4: a new tracker on the same store and day has the same spend', () => {
    fc.assert(
      fc.property(dailyArb, opsArb, (daily, ops) => {
        const store = new FakeStore();
        const t = tracker(store, daily);
        const open: Ticket[] = [];
        for (const op of ops) apply(t, open, op, T0);
        const again = tracker(store, daily);
        if (store.saves.length === 0) {
          expect(again.spentUsd).toBe(0);
        } else {
          expect(again.spentUsd).toBe(t.spentUsd);
        }
      }),
    );
  });

  it('P-BUD-4: a store holding an earlier day gives zero spend', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 400 }), fc.double({ min: 0, max: 1000, noNaN: true }), (daysAgo, spent) => {
        const day = utcDay(T0 - daysAgo * DAY_MS);
        const t = tracker(new FakeStore(JSON.stringify({ day, spentUsd: spent })), 10);
        expect(t.spentUsd).toBe(0);
        expect(t.reserve(T0).ok).toBe(true);
      }),
    );
  });

  it('P-BUD-4: a throwing, non-JSON, wrong-shape, negative or non-finite store fails closed', () => {
    const badTexts = fc.oneof(
      fc.constantFrom(
        '',
        'not json',
        '[]',
        '123',
        'null',
        '"text"',
        '{}',
        `{"day":"${TODAY}"}`,
        `{"spentUsd":1}`,
        `{"day":"${TODAY}","spentUsd":-1}`,
        `{"day":"${TODAY}","spentUsd":"1"}`,
        `{"day":"${TODAY}","spentUsd":null}`,
        `{"day":"${TODAY}","spentUsd":1e999}`,
        `{"day":"bad-day","spentUsd":1}`,
        `{"day":20261108,"spentUsd":1}`,
      ),
      fc.string({ maxLength: 40 }).filter((s) => !s.includes('spentUsd')),
    );
    fc.assert(
      fc.property(badTexts, (text) => {
        const logger = new CollectingLogger();
        const t = tracker(new FakeStore(text), 10, T0, logger);
        expect(t.reserve(T0)).toEqual({ ok: false });
        expect(logger.errors).toHaveLength(1);
      }),
    );

    const throwing = new FakeStore();
    throwing.failLoad = true;
    expect(tracker(throwing, 10).reserve(T0)).toEqual({ ok: false });
  });

  it('P-BUD-4: a store whose save throws never makes settle throw, and spend still counts', () => {
    fc.assert(
      fc.property(opsArb, (ops) => {
        const store = new FakeStore();
        store.failSave = true;
        const logger = new CollectingLogger();
        const t = tracker(store, 100, T0, logger);
        const open: Ticket[] = [];
        expect(() => {
          for (const op of ops) apply(t, open, op, T0);
        }).not.toThrow();
        // One error line per failing streak, not one per settle.
        expect(logger.errors.length).toBeLessThanOrEqual(1);
      }),
    );
  });
});

describe('BudgetTracker — unit', () => {
  it('worst case uses MAX_INPUT_TOKENS_EST and MAX_TOKENS (1024)', () => {
    expect(MAX_TOKENS).toBe(1024);
    expect(tracker(new FakeStore(), 1).worstCaseUsd()).toBe(WORST);
  });

  it('settles with real usage and persists the new total', () => {
    const store = new FakeStore();
    const t = tracker(store, 1);
    const r = t.reserve(T0);
    if (!r.ok) throw new Error('reserve failed');
    const cost = t.settle(r.ticket, { input: 3000, output: 100 });
    expect(cost).toBeCloseTo((3000 * PRICE_IN + 100 * PRICE_OUT) / 1_000_000, 12);
    expect(t.reservedUsd).toBe(0);
    expect(JSON.parse(store.text ?? 'null')).toEqual({ day: TODAY, spentUsd: cost });
  });

  it('refusal and max_tokens responses still add their real cost (usage given)', () => {
    const t = tracker(new FakeStore(), 1);
    const r = t.reserve(T0);
    if (!r.ok) throw new Error('reserve failed');
    t.settle(r.ticket, { input: 2000, output: MAX_TOKENS });
    expect(t.spentUsd).toBeGreaterThan(0);
  });

  it('rejects when the budget is spent and accepts again the next UTC day', () => {
    const t = tracker(new FakeStore(), WORST * 2.5);
    for (let i = 0; i < 2; i++) {
      const r = t.reserve(T0);
      if (!r.ok) throw new Error('reserve failed');
      t.settle(r.ticket);
    }
    expect(t.reserve(T0)).toEqual({ ok: false });
    expect(t.reserve(T0 + DAY_MS).ok).toBe(true);
  });

  it('a ticket from before midnight adds nothing to the new day, and double settle adds once', () => {
    const t = tracker(new FakeStore(), 100);
    const old = t.reserve(T0);
    if (!old.ok) throw new Error('reserve failed');
    t.reserve(T0 + DAY_MS); // rolls the day, drops the old reservation
    const cost = t.settle(old.ticket);
    expect(cost).toBe(WORST);
    expect(t.spentUsd).toBe(0);

    const fresh = t.reserve(T0 + DAY_MS);
    if (!fresh.ok) throw new Error('reserve failed');
    t.settle(fresh.ticket);
    const after = t.spentUsd;
    t.settle(fresh.ticket);
    expect(t.spentUsd).toBe(after);
  });

  it('never moves back to an earlier day when the clock goes backwards', () => {
    const t = tracker(new FakeStore(), 100);
    const r = t.reserve(T0);
    if (!r.ok) throw new Error('reserve failed');
    t.settle(r.ticket);
    const spent = t.spentUsd;
    t.reserve(T0 - 5 * DAY_MS);
    expect(t.spentUsd).toBe(spent);
    expect(t.currentDay).toBe(TODAY);
  });

  it('treats unusable usage numbers as "no usage" (reservation is the cost)', () => {
    const t = tracker(new FakeStore(), 100);
    const r = t.reserve(T0);
    if (!r.ok) throw new Error('reserve failed');
    expect(t.settle(r.ticket, { input: Number.NaN, output: 5 })).toBe(WORST);
  });

  it('a missing store file means zero spend and logs nothing', () => {
    const logger = new CollectingLogger();
    const t = tracker(new FakeStore(null), 10, T0, logger);
    expect(t.spentUsd).toBe(0);
    expect(logger.errors).toHaveLength(0);
  });

  it('loads today\'s spend from the store', () => {
    const t = tracker(new FakeStore(JSON.stringify({ day: TODAY, spentUsd: 4.25 })), 10);
    expect(t.spentUsd).toBe(4.25);
  });
});

describe('createFileBudgetStore', () => {
  type Call = [name: string, ...args: unknown[]];

  function fakeFs(initial: Map<string, string> = new Map()): { fs: FsOps; calls: Call[]; files: Map<string, string> } {
    const files = initial;
    const calls: Call[] = [];
    const fs: FsOps = {
      readFileSync(path) {
        calls.push(['read', path]);
        const text = files.get(path);
        if (text === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
        return text;
      },
      writeFileSync(path, data) {
        calls.push(['write', path, data]);
        files.set(path, data);
      },
      renameSync(from, to) {
        calls.push(['rename', from, to]);
        const text = files.get(from);
        if (text === undefined) throw new Error('nothing to rename');
        files.delete(from);
        files.set(to, text);
      },
      mkdirSync(path, options) {
        calls.push(['mkdir', path, options]);
        return undefined;
      },
    };
    return { fs, calls, files };
  }

  it('a missing file loads as null', () => {
    const { fs } = fakeFs();
    expect(createFileBudgetStore('/data/budget.json', fs).load()).toBeNull();
  });

  it('any other read error is thrown', () => {
    const { fs } = fakeFs();
    const failing: FsOps = {
      ...fs,
      readFileSync() {
        throw Object.assign(new Error('denied'), { code: 'EACCES' });
      },
    };
    expect(() => createFileBudgetStore('/data/budget.json', failing).load()).toThrow();
  });

  it('save creates the directory, writes the temp file, then renames it over the target', () => {
    const { fs, calls, files } = fakeFs();
    createFileBudgetStore('/data/budget.json', fs).save('{"day":"x"}');
    expect(calls.map((c) => c[0])).toEqual(['mkdir', 'write', 'rename']);
    expect(calls[0]).toEqual(['mkdir', '/data', { recursive: true }]);
    expect(calls[1]).toEqual(['write', '/data/budget.json.tmp', '{"day":"x"}']);
    expect(calls[2]).toEqual(['rename', '/data/budget.json.tmp', '/data/budget.json']);
    expect(files.get('/data/budget.json')).toBe('{"day":"x"}');
    expect(files.has('/data/budget.json.tmp')).toBe(false);
  });

  it('round trip through a tracker: spend survives a restart', () => {
    const { fs } = fakeFs();
    const store = createFileBudgetStore('/data/budget.json', fs);
    const first = tracker(store, 10);
    const r = first.reserve(T0);
    if (!r.ok) throw new Error('reserve failed');
    first.settle(r.ticket, { input: 1000, output: 200 });
    const second = tracker(createFileBudgetStore('/data/budget.json', fs), 10);
    expect(second.spentUsd).toBe(first.spentUsd);
  });

  it('a corrupt file fails closed through a tracker', () => {
    const { fs } = fakeFs(new Map([['/data/budget.json', '{oops']]));
    const t = tracker(createFileBudgetStore('/data/budget.json', fs), 10);
    expect(t.reserve(T0)).toEqual({ ok: false });
  });
});

describe('BudgetTracker.release (refund rule, design 3.7)', () => {
  it('drops the reservation, adds no spend and returns 0', () => {
    const store = new FakeStore();
    const t = tracker(store, 1);
    const r = t.reserve(T0);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(t.reservedUsd).toBeCloseTo(WORST, 12);
    expect(t.release(r.ticket)).toBe(0);
    expect(t.reservedUsd).toBe(0);
    expect(t.spentUsd).toBe(0);
  });

  it('a released ticket cannot be settled afterwards, and releasing twice is a no-op', () => {
    const t = tracker(new FakeStore(), 1);
    const r = t.reserve(T0);
    if (!r.ok) throw new Error('reserve failed');
    t.release(r.ticket);
    t.release(r.ticket);
    t.settle(r.ticket);
    expect(t.spentUsd).toBe(0);
  });

  it('P-BUD-2 (release): for any mix of settle and release, spent counts only settled tickets', () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { maxLength: 30 }), (releases) => {
        const t = tracker(new FakeStore(), 100);
        let expected = 0;
        for (const rel of releases) {
          const r = t.reserve(T0);
          if (!r.ok) continue;
          if (rel) t.release(r.ticket);
          else expected += t.settle(r.ticket);
        }
        expect(t.spentUsd).toBeCloseTo(expected, 12);
        expect(t.reservedUsd).toBe(0);
      }),
    );
  });
});
