// @vitest-environment happy-dom
/**
 * ModeSelector.test.ts — Three buttons, one pressed for every state (MYST-11.1).
 *
 * Changed by mode-switch-now: a click only calls `onSelect`; the toy screen
 * decides what a tap does (see ToyScreen.switch.test.ts). The pressed button
 * still follows `pendingMode ?? mode` of the round store.
 */
import { describe, it, expect, vi } from 'vitest';
import * as fc from 'fast-check';
import { createModeSelector } from './ModeSelector.js';
import { createRoundStore } from '../store/round.js';
import type { RoundStore } from '../store/round.js';
import { INITIAL_ROUND_STATE } from '../../../shared/logic/round.js';
import type { GameMode, RoundState } from '../../../shared/types/index.js';

function realStore(): RoundStore {
  return createRoundStore({
    playSfx: vi.fn(),
    speakWord: vi.fn().mockResolvedValue(undefined),
    spellLetters: vi.fn().mockResolvedValue(undefined),
    recordSrs: vi.fn(),
    scheduleTimer: () => () => undefined,
  });
}

/** The simplest owner: every click goes straight to the round store. */
function selectorFor(store: RoundStore) {
  return createModeSelector({ store, onSelect: (mode) => store.dispatch({ type: 'SET_MODE', mode }) });
}

/** A store whose state is set by hand, with a count of live listeners. */
function fakeStore(state: RoundState) {
  let s = state;
  const listeners = new Set<() => void>();
  const dispatch = vi.fn();
  const store: RoundStore = {
    getState: () => s,
    dispatch,
    subscribe: (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  return {
    store,
    dispatch,
    listeners,
    set: (next: RoundState) => {
      s = next;
      for (const l of [...listeners]) l();
    },
  };
}

function pressed(root: HTMLElement): boolean[] {
  return Array.from(root.querySelectorAll('button')).map((b) => b.getAttribute('aria-pressed') === 'true');
}

describe('createModeSelector', () => {
  it('has three buttons: Spell, Say It and Mystery', () => {
    const root = selectorFor(realStore());
    const buttons = Array.from(root.querySelectorAll('button'));
    expect(buttons).toHaveLength(3);
    expect(buttons.map((b) => b.textContent)).toEqual(['🔊 Spell', '🔡 Say It', '👻 Mystery']);
    expect(buttons[2]?.getAttribute('aria-label')).toBe('Mystery mode: guess the letters of a hidden word');
  });

  it('exactly one button is pressed for every mode and pendingMode', () => {
    const modes: GameMode[] = ['spell', 'say-it', 'mystery'];
    const pendings: (GameMode | null)[] = [null, ...modes];
    for (const mode of modes) {
      for (const pendingMode of pendings) {
        const { store } = fakeStore({ ...INITIAL_ROUND_STATE, mode, pendingMode });
        const root = createModeSelector({ store, onSelect: () => undefined });
        const p = pressed(root);
        expect(p.filter(Boolean)).toHaveLength(1);
        const effective = pendingMode ?? mode;
        expect(p).toEqual([effective === 'spell', effective === 'say-it', effective === 'mystery']);
      }
    }
  });

  it('a click calls onSelect with the right mode, and does not touch the store by itself', () => {
    const { store, dispatch } = fakeStore(INITIAL_ROUND_STATE);
    const onSelect = vi.fn();
    const root = createModeSelector({ store, onSelect });
    const [spell, sayIt, mystery] = Array.from(root.querySelectorAll('button'));
    mystery?.click();
    sayIt?.click();
    spell?.click();
    expect(onSelect.mock.calls.map((c) => c[0])).toEqual(['mystery', 'say-it', 'spell']);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('with the real store, Mystery is pressed at once when idle', () => {
    const store = realStore();
    const root = selectorFor(store);
    Array.from(root.querySelectorAll('button'))[2]?.click();
    expect(store.getState().mode).toBe('mystery');
    expect(pressed(root)).toEqual([false, false, true]);
  });

  it('with the real store, a tap during a Spell word switches at once: the pressed button is the running mode', () => {
    const store = realStore();
    const root = selectorFor(store);
    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    Array.from(root.querySelectorAll('button'))[1]?.click(); // Say It
    expect(store.getState().mode).toBe('say-it');
    expect(store.getState().pendingMode).toBeNull();
    expect(store.getState().phase).toBe('listening');
    expect(pressed(root)).toEqual([false, true, false]);
  });

  it('with the real store, a tap while the outcome shows is pressed and waits', () => {
    const store = realStore();
    const root = selectorFor(store);
    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    store.dispatch({ type: 'AUDIO_DONE' });
    for (const letter of 'cat') store.dispatch({ type: 'LETTER', letter });
    store.dispatch({ type: 'SUBMIT' });
    expect(store.getState().phase).toBe('feedback-correct');
    Array.from(root.querySelectorAll('button'))[2]?.click(); // Mystery
    expect(store.getState().mode).toBe('spell');
    expect(store.getState().pendingMode).toBe('mystery');
    expect(pressed(root)).toEqual([false, false, true]);
  });

  it('follows the store when it changes', () => {
    const fake = fakeStore(INITIAL_ROUND_STATE);
    const root = createModeSelector({ store: fake.store, onSelect: () => undefined });
    expect(pressed(root)).toEqual([true, false, false]);
    fake.set({ ...INITIAL_ROUND_STATE, mode: 'mystery' });
    expect(pressed(root)).toEqual([false, false, true]);
  });

  it('one is always pressed, whatever the sequence of clicks (property)', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(0, 1, 2), { maxLength: 20 }), (clicks) => {
        const store = realStore();
        const root = selectorFor(store);
        const buttons = Array.from(root.querySelectorAll('button'));
        for (const i of clicks) buttons[i]?.click();
        expect(pressed(root).filter(Boolean)).toHaveLength(1);
      }),
      { numRuns: 50 },
    );
  });

  it('destroy() removes the listeners and is safe twice', () => {
    const fake = fakeStore(INITIAL_ROUND_STATE);
    const onSelect = vi.fn();
    const root = createModeSelector({ store: fake.store, onSelect });
    expect(fake.listeners.size).toBe(1);
    root.destroy();
    expect(fake.listeners.size).toBe(0);
    Array.from(root.querySelectorAll('button'))[0]?.click();
    expect(onSelect).not.toHaveBeenCalled();
    expect(() => root.destroy()).not.toThrow();
  });
});
