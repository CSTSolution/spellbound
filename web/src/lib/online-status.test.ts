import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createOnlineStatus } from './online-status.js';

type FakeTarget = {
  addEventListener(type: 'online' | 'offline', fn: () => void): void;
  removeEventListener(type: 'online' | 'offline', fn: () => void): void;
  count(): number;
  fire(type: 'online' | 'offline'): void;
};

function fakeTarget(): FakeTarget {
  const handlers = { online: new Set<() => void>(), offline: new Set<() => void>() };
  return {
    addEventListener: (type, fn) => void handlers[type].add(fn),
    removeEventListener: (type, fn) => void handlers[type].delete(fn),
    count: () => handlers.online.size + handlers.offline.size,
    fire: (type) => {
      for (const fn of [...handlers[type]]) fn();
    },
  };
}

describe('createOnlineStatus', () => {
  it('reads navigator.onLine at call time', () => {
    const nav: { onLine?: boolean } = { onLine: true };
    const status = createOnlineStatus({ nav, target: fakeTarget() });
    expect(status.isOffline()).toBe(false);
    nav.onLine = false;
    expect(status.isOffline()).toBe(true);
  });

  it('says "not offline" without navigator', () => {
    const status = createOnlineStatus({ nav: undefined, target: undefined });
    expect(status.isOffline()).toBe(false);
    expect(() => status.subscribe(() => undefined)()).not.toThrow();
  });

  it('adds listeners with the first subscriber and removes them with the last', () => {
    const target = fakeTarget();
    const status = createOnlineStatus({ nav: { onLine: true }, target });
    expect(target.count()).toBe(0);
    const a = status.subscribe(() => undefined);
    const b = status.subscribe(() => undefined);
    expect(target.count()).toBe(2);
    a();
    expect(target.count()).toBe(2);
    b();
    expect(target.count()).toBe(0);
  });

  it('calls each listener once per event with the current value', () => {
    const nav: { onLine?: boolean } = { onLine: true };
    const target = fakeTarget();
    const status = createOnlineStatus({ nav, target });
    const seen: boolean[] = [];
    status.subscribe((offline) => seen.push(offline));
    nav.onLine = false;
    target.fire('offline');
    nav.onLine = true;
    target.fire('online');
    expect(seen).toEqual([true, false]);
  });

  it('stops calling a listener after its unsubscribe, and unsubscribe twice is harmless', () => {
    const target = fakeTarget();
    const status = createOnlineStatus({ nav: { onLine: false }, target });
    const seen: boolean[] = [];
    const keep = status.subscribe(() => undefined);
    const off = status.subscribe((o) => seen.push(o));
    off();
    off();
    target.fire('offline');
    expect(seen).toEqual([]);
    expect(target.count()).toBe(2);
    keep();
  });

  it('destroy removes the listeners and is idempotent', () => {
    const target = fakeTarget();
    const status = createOnlineStatus({ nav: { onLine: true }, target });
    const seen: boolean[] = [];
    status.subscribe((o) => seen.push(o));
    status.destroy();
    status.destroy();
    expect(target.count()).toBe(0);
    target.fire('offline');
    expect(seen).toEqual([]);
  });

  it('keeps calling the others when one listener throws', () => {
    const target = fakeTarget();
    const status = createOnlineStatus({ nav: { onLine: false }, target });
    const seen: boolean[] = [];
    status.subscribe(() => {
      throw new Error('broken');
    });
    status.subscribe((o) => seen.push(o));
    target.fire('offline');
    expect(seen).toEqual([true]);
  });
});

describe('P16: the online status cleans up', () => {
  type Op = { kind: 'sub' } | { kind: 'unsub'; index: number } | { kind: 'destroy' } | { kind: 'event'; offline: boolean };
  const op: fc.Arbitrary<Op> = fc.oneof(
    fc.constant({ kind: 'sub' } as Op),
    fc.nat(5).map((index): Op => ({ kind: 'unsub', index })),
    fc.constant({ kind: 'destroy' } as Op),
    fc.boolean().map((offline): Op => ({ kind: 'event', offline })),
  );

  it('holds for any sequence of operations', () => {
    fc.assert(
      fc.property(fc.array(op, { maxLength: 40 }), (ops) => {
        const nav: { onLine?: boolean } = { onLine: true };
        const target = fakeTarget();
        const status = createOnlineStatus({ nav, target });
        const live: { off: () => void; calls: boolean[]; active: boolean }[] = [];

        for (const o of ops) {
          if (o.kind === 'sub') {
            const entry: { off: () => void; calls: boolean[]; active: boolean } = {
              off: () => undefined,
              calls: [],
              active: true,
            };
            entry.off = status.subscribe((v) => entry.calls.push(v));
            live.push(entry);
          } else if (o.kind === 'unsub') {
            const e = live[o.index % Math.max(live.length, 1)];
            if (e !== undefined) {
              e.off();
              e.off();
              e.active = false;
            }
          } else if (o.kind === 'destroy') {
            status.destroy();
            status.destroy();
            for (const e of live) e.active = false;
          } else {
            nav.onLine = !o.offline;
            const before = live.map((e) => e.calls.length);
            target.fire(o.offline ? 'offline' : 'online');
            live.forEach((e, i) => {
              const delta = e.calls.length - (before[i] ?? 0);
              expect(delta).toBe(e.active ? 1 : 0);
              if (e.active) expect(e.calls[e.calls.length - 1]).toBe(o.offline);
            });
          }
          expect(status.isOffline()).toBe(nav.onLine === false);
          const activeCount = live.filter((e) => e.active).length;
          if (activeCount === 0) expect(target.count()).toBe(0);
        }
        status.destroy();
        expect(target.count()).toBe(0);
      }),
      { numRuns: 100 },
    );
  });
});
