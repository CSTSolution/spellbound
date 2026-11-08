import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { registerServiceWorker, SW_WARNING, type SwRegisterDeps } from './sw-register.js';

type Calls = {
  register: { url: string; opts: { scope: string; updateViaCache: 'none' } }[];
  warns: string[];
  loadCallbacks: (() => void)[];
  idleCallbacks: (() => void)[];
};

function setup(over: Partial<SwRegisterDeps> = {}): { deps: SwRegisterDeps; calls: Calls } {
  const calls: Calls = { register: [], warns: [], loadCallbacks: [], idleCallbacks: [] };
  const deps: SwRegisterDeps = {
    prod: true,
    secure: true,
    serviceWorker: {
      register: async (url, opts) => {
        calls.register.push({ url, opts });
        return {};
      },
    },
    readyState: () => 'loading',
    onLoad: (fn) => calls.loadCallbacks.push(fn),
    whenIdle: (fn) => calls.idleCallbacks.push(fn),
    warn: (m) => calls.warns.push(m),
    ...over,
  };
  return { deps, calls };
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 1));

describe('registerServiceWorker', () => {
  it('does nothing in dev', () => {
    const { deps, calls } = setup({ prod: false });
    registerServiceWorker(deps);
    expect(calls.loadCallbacks).toHaveLength(0);
    expect(calls.idleCallbacks).toHaveLength(0);
    expect(calls.register).toHaveLength(0);
  });

  it('does nothing in an insecure context', () => {
    const { deps, calls } = setup({ secure: false });
    registerServiceWorker(deps);
    expect(calls.loadCallbacks).toHaveLength(0);
    expect(calls.register).toHaveLength(0);
  });

  it('does nothing without browser support', () => {
    const { deps, calls } = setup({ serviceWorker: undefined });
    registerServiceWorker(deps);
    expect(calls.loadCallbacks).toHaveLength(0);
    expect(calls.register).toHaveLength(0);
  });

  it('registers once, with the exact arguments, only after load and idle', async () => {
    const { deps, calls } = setup();
    registerServiceWorker(deps);
    expect(calls.register).toHaveLength(0);
    expect(calls.loadCallbacks).toHaveLength(1);

    calls.loadCallbacks[0]?.();
    expect(calls.register).toHaveLength(0);
    expect(calls.idleCallbacks).toHaveLength(1);

    calls.idleCallbacks[0]?.();
    await flush();
    expect(calls.register).toEqual([{ url: '/sw.js', opts: { scope: '/', updateViaCache: 'none' } }]);
    expect(calls.warns).toEqual([]);
  });

  it('skips the load wait when the page is already complete', () => {
    const { deps, calls } = setup({ readyState: () => 'complete' });
    registerServiceWorker(deps);
    expect(calls.loadCallbacks).toHaveLength(0);
    expect(calls.idleCallbacks).toHaveLength(1);
  });

  it('ignores a synchronous throw from register, with only the fixed warning', () => {
    const { deps, calls } = setup({
      readyState: () => 'complete',
      whenIdle: (fn) => fn(),
      serviceWorker: {
        register: () => {
          throw new Error('secret detail');
        },
      },
    });
    expect(() => registerServiceWorker(deps)).not.toThrow();
    expect(calls.warns).toEqual([SW_WARNING]);
  });

  it('ignores a rejection, with only the fixed warning', async () => {
    const { deps, calls } = setup({
      readyState: () => 'complete',
      whenIdle: (fn) => fn(),
      serviceWorker: { register: () => Promise.reject(new Error('secret detail')) },
    });
    registerServiceWorker(deps);
    await flush();
    expect(calls.warns).toEqual([SW_WARNING]);
  });

  it('survives a warn that throws', async () => {
    const { deps } = setup({
      readyState: () => 'complete',
      whenIdle: (fn) => fn(),
      serviceWorker: { register: () => Promise.reject(new Error('x')) },
      warn: () => {
        throw new Error('console broken');
      },
    });
    expect(() => registerServiceWorker(deps)).not.toThrow();
    await flush();
  });
});

describe('P15: registration never breaks the toy', () => {
  it('holds for any combination of conditions', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.boolean(),
        fc.boolean(),
        fc.constantFrom('absent', 'ok', 'throws', 'rejects'),
        fc.constantFrom<DocumentReadyState>('loading', 'interactive', 'complete'),
        fc.constantFrom('immediate', 'never', 'throws'),
        async (prod, secure, support, readyState, idle) => {
          const registered: unknown[][] = [];
          const warns: string[] = [];
          const loads: (() => void)[] = [];
          const serviceWorker: SwRegisterDeps['serviceWorker'] =
            support === 'absent'
              ? undefined
              : {
                  register: (url, opts) => {
                    registered.push([url, opts]);
                    if (support === 'throws') throw new Error('boom');
                    return support === 'rejects' ? Promise.reject(new Error('no')) : Promise.resolve({});
                  },
                };
          const deps: SwRegisterDeps = {
            prod,
            secure,
            serviceWorker,
            readyState: () => readyState,
            onLoad: (fn) => loads.push(fn),
            whenIdle: (fn) => {
              if (idle === 'immediate') fn();
              if (idle === 'throws') throw new Error('idle');
            },
            warn: (m) => warns.push(m),
          };

          expect(registerServiceWorker(deps)).toBeUndefined();
          for (const fn of loads) fn();
          await flush();

          if (!prod || !secure || support === 'absent') expect(registered).toHaveLength(0);
          for (const r of registered) expect(r).toEqual(['/sw.js', { scope: '/', updateViaCache: 'none' }]);
          if (readyState !== 'complete' && loads.length === 0) expect(registered).toHaveLength(0);
          for (const w of warns) expect(w).toBe(SW_WARNING);
        },
      ),
      { numRuns: 120 },
    );
  });
});
