// @vitest-environment happy-dom
/**
 * ToyScreen.mystery.lifecycle.test.ts — mounting and unmounting the toy 5
 * times leaves the listener counts of the round, settings and Mystery stores
 * unchanged, and no timer pending (MYST-15.2, MYST-15.3).
 *
 * The Mystery store is made inside the toy screen, so `createMysteryStore` is
 * wrapped to count its live listeners.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const created = vi.hoisted(() => ({ counts: [] as Array<() => number> }));

vi.mock('../store/mystery.js', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../store/mystery.js')>();
  return {
    ...mod,
    createMysteryStore: (handlers: Parameters<typeof mod.createMysteryStore>[0]) => {
      const store = mod.createMysteryStore(handlers);
      let live = 0;
      created.counts.push(() => live);
      return {
        ...store,
        subscribe: (listener: () => void): (() => void) => {
          live += 1;
          const off = store.subscribe(listener);
          let released = false;
          return () => {
            if (!released) {
              released = true;
              live -= 1;
            }
            off();
          };
        },
      };
    },
  };
});

import { createRoundStore } from '../store/round.js';
import type { RoundStore } from '../store/round.js';
import { createSettingsStore } from '../store/settings.js';
import type { SettingsStore } from '../store/settings.js';
import { mountToyScreen } from './ToyScreen.js';
import type { AudioEngine } from '../audio/engine.js';
import type { PracticeEngine } from '../store/practice.js';
import type { WordPack } from '../../../shared/types/index.js';

const PACK: WordPack = {
  id: 'test',
  title: 'Test pack',
  ageRange: { min: 6, max: 10 },
  words: [{ word: 'cat', audioUrl: '/audio/words/cat.mp3' }],
};

function makePractice(): PracticeEngine {
  return {
    loadPack: () => Promise.resolve(),
    next: () => null,
    record: () => undefined,
    deletePack: () => undefined,
  };
}

function makeEngine(): AudioEngine {
  return {
    play: vi.fn(),
    playLetter: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    speakEntry: vi.fn<() => Promise<string>>().mockResolvedValue('audio'),
    setQuiet: vi.fn(),
    stopVoice: vi.fn(),
    isQuiet: false,
    onError: undefined,
  } as unknown as AudioEngine;
}

/** Wrap `subscribe` so the number of live listeners can be read. */
function counted<T extends { subscribe: (l: () => void) => () => void }>(target: T): { target: T; count: () => number } {
  let live = 0;
  const original = target.subscribe;
  const wrapped: T = {
    ...target,
    subscribe: (listener: () => void): (() => void) => {
      live += 1;
      const unsub = original(listener);
      let released = false;
      return () => {
        if (!released) {
          released = true;
          live -= 1;
        }
        unsub();
      };
    },
  };
  return { target: wrapped, count: () => live };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
  created.counts.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  delete document.documentElement.dataset['reducedMotion'];
  delete document.documentElement.dataset['dyslexiaFont'];
});

describe('Mystery lifecycle', () => {
  it('5 mount/unmount cycles leave all listener counts unchanged and no timer pending', async () => {
    const mem = new Map<string, string>();
    const roundC = counted<RoundStore>(
      createRoundStore({
        playSfx: vi.fn(),
        speakWord: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
        spellLetters: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
        recordSrs: vi.fn(),
        scheduleTimer: (ms, event, dispatch) => {
          const id = setTimeout(() => dispatch(event), ms);
          return () => clearTimeout(id);
        },
      }),
    );
    const settingsC = counted<SettingsStore>(
      createSettingsStore({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) }, null),
    );
    roundC.target.dispatch({ type: 'SET_MODE', mode: 'mystery' });
    const roundBefore = roundC.count();
    const settingsBefore = settingsC.count();

    for (let i = 0; i < 5; i += 1) {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const teardown = mountToyScreen(container, roundC.target, makeEngine(), PACK, settingsC.target, makePractice(), {
        showSplash: false,
        random: () => 0,
      });
      await flush();
      expect(roundC.count()).toBeGreaterThan(roundBefore);
      expect(settingsC.count()).toBeGreaterThan(settingsBefore);

      // Leave a Mystery round in progress with a timer and a voice pending.
      for (const l of 'cat') {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: l, bubbles: true }));
      }
      expect(vi.getTimerCount()).toBeGreaterThan(0);

      teardown();
      container.remove();
      expect(vi.getTimerCount()).toBe(0);
    }

    expect(created.counts).toHaveLength(5);
    for (const mysteryCount of created.counts) expect(mysteryCount()).toBe(0);
    expect(roundC.count()).toBe(roundBefore);
    expect(settingsC.count()).toBe(settingsBefore);
  });

  it('a pack change builds a new screen with a new bag and nothing left over', async () => {
    const roundC = counted<RoundStore>(
      createRoundStore({
        playSfx: vi.fn(),
        speakWord: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
        spellLetters: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
        recordSrs: vi.fn(),
        scheduleTimer: () => () => undefined,
      }),
    );
    const settings = createSettingsStore({ getItem: () => null, setItem: () => undefined }, null);
    roundC.target.dispatch({ type: 'SET_MODE', mode: 'mystery' });

    const engine = makeEngine();
    const first = document.createElement('div');
    document.body.appendChild(first);
    const teardownA = mountToyScreen(first, roundC.target, engine, PACK, settings, makePractice(), { showSplash: false });
    await flush();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'q', bubbles: true }));
    teardownA();
    first.remove();

    // The old screen's key handler is gone: a key press reaches only the new screen.
    const second = document.createElement('div');
    document.body.appendChild(second);
    const teardownB = mountToyScreen(second, roundC.target, engine, PACK, settings, makePractice(), { showSplash: false });
    await flush();
    const announcements = second.querySelectorAll('.mystery-announcement');
    expect(announcements).toHaveLength(1);
    expect(announcements[0]?.textContent).toMatch(/^New word\./); // a fresh round, no guess carried over
    teardownB();
    expect(vi.getTimerCount()).toBe(0);
  });
});
