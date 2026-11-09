// @vitest-environment happy-dom
/**
 * ToyScreen.lifecycle.test.ts — mounting and unmounting the toy must not leak
 * store or settings listeners (toy-lifecycle bugfix, problem 1).
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRoundStore } from '../store/round.js';
import type { RoundStore } from '../store/round.js';
import { createSettingsStore } from '../store/settings.js';
import type { SettingsStore } from '../store/settings.js';
import { mountToyScreen } from './ToyScreen.js';
import { createScreenSwitcher } from './screen-switcher.js';
import type { AudioEngine } from '../audio/engine.js';
import type { PracticeEngine } from '../store/practice.js';
import type { WordPack } from '../../../shared/types/index.js';

/** A practice engine whose cards never finish loading, so no round starts by itself. */
function makePractice(): PracticeEngine {
  return {
    loadPack: () => new Promise<void>(() => undefined),
    next: () => null,
    record: () => undefined,
    deletePack: () => undefined,
  };
}

const PACK: WordPack = {
  id: 'test',
  title: 'Test pack',
  ageRange: { min: 6, max: 10 },
  words: [
    { word: 'cat', audioUrl: '/audio/words/cat.mp3' },
    { word: 'dog', audioUrl: '/audio/words/dog.mp3' },
  ],
};

function makeEngine(): AudioEngine {
  return {
    play: vi.fn(),
    playWord: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    playLetter: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    playLetterSequence: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    setQuiet: vi.fn(),
    stopVoice: vi.fn(),
    isQuiet: false,
    onError: undefined,
  } as unknown as AudioEngine;
}

/** Wrap `subscribe` so the number of live listeners can be read. */
function counted<T extends { subscribe: (l: () => void) => () => void }>(
  target: T,
): { target: T; count: () => number } {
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

function makeRig(): {
  store: RoundStore;
  settings: SettingsStore;
  storeCount: () => number;
  settingsCount: () => number;
} {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string): string | null => mem.get(k) ?? null,
    setItem: (k: string, v: string): void => {
      mem.set(k, v);
    },
  };
  const rawStore = createRoundStore({
    playSfx: vi.fn(),
    speakWord: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    spellLetters: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    recordSrs: vi.fn(),
    scheduleTimer: () => () => undefined,
  });
  const s = counted(rawStore);
  const t = counted(createSettingsStore(storage, null));
  return { store: s.target, settings: t.target, storeCount: s.count, settingsCount: t.count };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('toy lifecycle — no listener leaks', () => {
  it('mounting and unmounting ToyScreen 5 times leaves listener counts unchanged', () => {
    const { store, settings, storeCount, settingsCount } = makeRig();
    const engine = makeEngine();
    const storeBefore = storeCount();
    const settingsBefore = settingsCount();

    for (let i = 0; i < 5; i += 1) {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const teardown = mountToyScreen(container, store, engine, PACK, settings, makePractice(), { showSplash: false });
      expect(storeCount()).toBeGreaterThan(storeBefore); // it really subscribed
      teardown();
      container.remove();
    }

    expect(storeCount()).toBe(storeBefore);
    expect(settingsCount()).toBe(settingsBefore);
  });

  it('teardown can be called twice without error or negative counts', () => {
    const { store, settings, storeCount, settingsCount } = makeRig();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const teardown = mountToyScreen(container, store, makeEngine(), PACK, settings, makePractice(), {
      showSplash: false,
    });
    teardown();
    expect(() => teardown()).not.toThrow();
    expect(storeCount()).toBe(0);
    expect(settingsCount()).toBe(0);
  });

  it('the screen switcher releases the toy listeners when it shows another screen', () => {
    const { store, settings, storeCount, settingsCount } = makeRig();
    const engine = makeEngine();
    const switcher = createScreenSwitcher(document.body);

    for (let i = 0; i < 5; i += 1) {
      switcher.show((el) =>
        mountToyScreen(el, store, engine, PACK, settings, makePractice(), { showSplash: false }),
      );
    }
    switcher.show(() => () => undefined); // the parent area

    expect(storeCount()).toBe(0);
    expect(settingsCount()).toBe(0);
    switcher.clear();
  });
});
