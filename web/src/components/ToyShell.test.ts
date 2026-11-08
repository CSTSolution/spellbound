// @vitest-environment happy-dom
/**
 * ToyShell.test.ts — The shell wires the Mystery parts and destroys them all
 * (MYST-15.2).
 */
import { describe, it, expect, vi } from 'vitest';
import { createToyShell } from './ToyShell.js';
import { createRoundStore } from '../store/round.js';
import type { RoundStore } from '../store/round.js';
import { createMysteryStore } from '../store/mystery.js';
import type { MysteryStore } from '../store/mystery.js';
import { createSettingsStore } from '../store/settings.js';
import type { SettingsStore } from '../store/settings.js';
import { createLetterRouter } from '../lib/letter-input.js';
import type { AudioEngine } from '../audio/engine.js';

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

function rig() {
  const roundC = counted<RoundStore>(
    createRoundStore({
      playSfx: vi.fn(),
      speakWord: vi.fn().mockResolvedValue(undefined),
      spellLetters: vi.fn().mockResolvedValue(undefined),
      recordSrs: vi.fn(),
      scheduleTimer: () => () => undefined,
    }),
  );
  const mysteryC = counted<MysteryStore>(
    createMysteryStore({
      playSfx: () => undefined,
      speakLetter: () => Promise.resolve(),
      speakWord: () => new Promise<void>(() => undefined),
      scheduleTimer: () => () => undefined,
    }),
  );
  const settingsC = counted<SettingsStore>(createSettingsStore({ getItem: () => null, setItem: () => undefined }, null));
  const engine = { play: vi.fn() } as unknown as AudioEngine;
  const router = createLetterRouter({ round: roundC.target, mystery: mysteryC.target, playClick: () => undefined });
  const shell = createToyShell({
    store: roundC.target,
    mystery: mysteryC.target,
    router,
    engine,
    settings: settingsC.target,
    onReplay: () => undefined,
    getRevealLetters: () => [],
  });
  return { shell, round: roundC, mystery: mysteryC, settings: settingsC, engine };
}

describe('createToyShell', () => {
  it('shows the Hear it label when a Mystery round is started', () => {
    const { shell, mystery } = rig();
    const replay = shell.element.querySelector<HTMLButtonElement>('.replay-btn');
    expect(replay?.getAttribute('aria-label')).toBe('Replay word (Space)');
    mystery.target.dispatch({ type: 'START', entry: { word: 'cat' }, stepMs: 120 });
    expect(replay?.getAttribute('aria-label')).toBe('Hear the word (Space)');
    expect(replay?.hidden).toBe(false);
    expect(shell.element.querySelector('.mystery-cell')).not.toBeNull();
    expect(shell.element.querySelector('.lcd-strip')?.getAttribute('data-view')).toBe('mystery');
    shell.destroy();
  });

  it('a letter key press is a guess while Mystery is active', () => {
    const { shell, mystery, engine } = rig();
    mystery.target.dispatch({ type: 'START', entry: { word: 'cat' }, stepMs: 120 });
    shell.element.querySelector<HTMLButtonElement>('[data-letter="C"]')?.click();
    expect(mystery.target.getState().guessed).toEqual(['c']);
    expect(engine.play).not.toHaveBeenCalled(); // no key click
    shell.destroy();
  });

  it('destroy() releases every store and settings subscription', () => {
    const { shell, round, mystery, settings } = rig();
    expect(round.count()).toBeGreaterThan(0);
    expect(mystery.count()).toBeGreaterThan(0);
    expect(settings.count()).toBeGreaterThan(0);
    shell.destroy();
    expect(round.count()).toBe(0);
    expect(mystery.count()).toBe(0);
    expect(settings.count()).toBe(0);
  });

  it('destroy() is safe twice', () => {
    const { shell } = rig();
    shell.destroy();
    expect(() => shell.destroy()).not.toThrow();
  });
});

// phone-fit: up to 479 px phone-fit.css draws the shell as a grid with named areas
// (lcd, settings + replay, keypad). The areas are given to the children by class,
// and the DOM order is the tab order, so both are fixed here.
describe('createToyShell — structure that phone-fit.css relies on', () => {
  it('has settings, LCD, Replay and keypad as direct children, in that order', () => {
    const { shell } = rig();
    const classes = Array.from(shell.element.children).map((c) => c.classList[0]);
    expect(classes).toEqual(['shell-settings', 'lcd-strip', 'replay-btn', 'keypad']);
  });

  it('has the three settings buttons in the settings row', () => {
    const { shell } = rig();
    const buttons = shell.element.querySelectorAll('.shell-settings > button.shell-icon-btn');
    expect(buttons).toHaveLength(3);
  });
});
