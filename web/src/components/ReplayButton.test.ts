// @vitest-environment happy-dom
/**
 * ReplayButton.test.ts — Labels and visibility in each mode (MYST-8.1).
 */
import { describe, it, expect, vi } from 'vitest';
import { createReplayButton } from './ReplayButton.js';
import { createRoundStore } from '../store/round.js';
import { createMysteryStore } from '../store/mystery.js';

function rig() {
  const round = createRoundStore({
    playSfx: vi.fn(),
    speakWord: vi.fn().mockResolvedValue(undefined),
    spellLetters: vi.fn().mockResolvedValue(undefined),
    recordSrs: vi.fn(),
    scheduleTimer: () => () => undefined,
  });
  const mystery = createMysteryStore({
    playSfx: () => undefined,
    speakLetter: () => Promise.resolve(),
    speakWord: () => new Promise<void>(() => undefined),
    scheduleTimer: () => () => undefined,
  });
  const onReplay = vi.fn();
  const btn = createReplayButton({ store: round, mystery, onReplay });
  const label = (): string => btn.querySelector('span:last-child')?.textContent ?? '';
  return { round, mystery, btn, onReplay, label };
}

const entry = { word: 'cat' };

describe('ReplayButton', () => {
  it('Spell: keeps the old name and shows while listening or typing only', () => {
    const { round, btn, label } = rig();
    expect(btn.hidden).toBe(true);
    round.dispatch({ type: 'START', entry, mode: 'spell' });
    expect(btn.hidden).toBe(false);
    expect(btn.getAttribute('aria-label')).toBe('Replay word (Space)');
    expect(label()).toBe('Replay');
    round.dispatch({ type: 'AUDIO_DONE' });
    expect(btn.hidden).toBe(false);
  });

  it('Say It: the same old name and visibility', () => {
    const { round, btn, label } = rig();
    round.dispatch({ type: 'START', entry, mode: 'say-it' });
    expect(btn.hidden).toBe(false);
    expect(btn.getAttribute('aria-label')).toBe('Replay word (Space)');
    expect(label()).toBe('Replay');
  });

  it('hidden after a Spell round ends in feedback', () => {
    const { round, btn } = rig();
    round.dispatch({ type: 'START', entry, mode: 'spell' });
    round.dispatch({ type: 'AUDIO_DONE' });
    for (const l of 'CAT') round.dispatch({ type: 'LETTER', letter: l });
    round.dispatch({ type: 'SUBMIT' });
    expect(round.getState().phase).toBe('feedback-correct');
    expect(btn.hidden).toBe(true);
  });

  it('Mystery: "Hear it" with the name "Hear the word (Space)", visible while guessing', () => {
    const { mystery, btn, label } = rig();
    mystery.dispatch({ type: 'START', entry, stepMs: 120 });
    expect(btn.hidden).toBe(false);
    expect(btn.getAttribute('aria-hidden')).toBe('false');
    expect(btn.getAttribute('aria-label')).toBe('Hear the word (Space)');
    expect(label()).toBe('Hear it');
  });

  it('Mystery: not shown once the round has ended, but not `hidden` (keeps its space)', () => {
    const { mystery, btn } = rig();
    mystery.dispatch({ type: 'START', entry, stepMs: 120 });
    for (const l of 'cat') mystery.dispatch({ type: 'GUESS', letter: l });
    expect(mystery.getState().phase).toBe('solved');
    expect(btn.hidden).toBe(false);
    expect(btn.classList.contains('no-show')).toBe(true);
    expect(btn.getAttribute('aria-hidden')).toBe('true');
  });

  it('Mystery: Hear it shows again (no no-show) at the next round, and Spell never gets the class', () => {
    const { mystery, round, btn } = rig();
    mystery.dispatch({ type: 'START', entry: { word: 'a' }, stepMs: 120 });
    expect(btn.classList.contains('no-show')).toBe(false);
    mystery.dispatch({ type: 'GUESS', letter: 'a' });
    expect(btn.classList.contains('no-show')).toBe(true);
    mystery.dispatch({ type: 'HOLD_DONE' });
    mystery.dispatch({ type: 'AUDIO_DONE' });
    round.dispatch({ type: 'START', entry, mode: 'spell' });
    expect(btn.classList.contains('no-show')).toBe(false);
    expect(btn.hidden).toBe(false);
  });

  it('goes back to the old label when the Mystery round is over', () => {
    const { mystery, round, btn, label } = rig();
    mystery.dispatch({ type: 'START', entry: { word: 'a' }, stepMs: 120 });
    mystery.dispatch({ type: 'GUESS', letter: 'a' });
    mystery.dispatch({ type: 'HOLD_DONE' });
    mystery.dispatch({ type: 'AUDIO_DONE' });
    expect(mystery.getState().phase).toBe('idle');
    round.dispatch({ type: 'START', entry, mode: 'spell' });
    expect(label()).toBe('Replay');
    expect(btn.getAttribute('aria-label')).toBe('Replay word (Space)');
  });

  it('click calls onReplay', () => {
    const { btn, onReplay } = rig();
    btn.click();
    expect(onReplay).toHaveBeenCalledOnce();
  });

  it('destroy() removes both subscriptions and is safe twice', () => {
    const { round, mystery, btn } = rig();
    btn.destroy();
    mystery.dispatch({ type: 'START', entry, stepMs: 120 });
    round.dispatch({ type: 'START', entry, mode: 'spell' });
    expect(btn.hidden).toBe(true); // never updated
    expect(() => btn.destroy()).not.toThrow();
  });
});
