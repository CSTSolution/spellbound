// @vitest-environment happy-dom
/**
 * GhostDisplay.test.ts — The round view is unchanged; in a Mystery round the
 * LCD switches to the Mystery view and the ghost shows stage 0 to 6
 * (MYST-4.2, MYST-14.1, MYST-14.2).
 */
import { describe, it, expect, vi } from 'vitest';
import { createGhostDisplay } from './GhostDisplay.js';
import { createMysteryDisplay } from './MysteryDisplay.js';
import { createRoundStore } from '../store/round.js';
import { createMysteryStore } from '../store/mystery.js';
import { createAttemptDisplay } from './AttemptDisplay.js';

function rig(reducedMotion = false) {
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
  const mysteryEl = createMysteryDisplay({ mystery });
  const attemptEl = createAttemptDisplay({ store: round, getReducedMotion: () => reducedMotion });
  const ghost = createGhostDisplay({
    store: round,
    mystery,
    mysteryEl,
    getReducedMotion: () => reducedMotion,
    getRevealLetters: () => [],
    attemptEl,
  });
  const wrapper = ghost.element.querySelector('.ghost-wrapper') as HTMLElement;
  const begin = (word = 'cat'): void => mystery.dispatch({ type: 'START', entry: { word }, stepMs: 120 });
  const guess = (letters: string): void => {
    for (const l of letters) mystery.dispatch({ type: 'GUESS', letter: l });
  };
  return { round, mystery, ghost, wrapper, attemptEl, mysteryEl, begin, guess };
}

const stageClass = (el: HTMLElement): string[] => Array.from(el.classList).filter((c) => c.startsWith('ghost--stage-'));

describe('GhostDisplay — round view (Mystery idle)', () => {
  it('keeps the old view: data-view round, the round message, no stage class', () => {
    const { ghost, round, wrapper } = rig();
    expect(ghost.element.dataset['view']).toBe('round');
    expect(ghost.element.querySelector('.lcd-text--dim')?.textContent).toBe('READY?');
    round.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    expect(ghost.element.querySelector('.lcd-text--dim')?.textContent).toBe('LISTEN...');
    expect(stageClass(wrapper)).toEqual([]);
  });

  it('still bounces on a correct round answer', () => {
    const { round, wrapper } = rig(false);
    round.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    round.dispatch({ type: 'AUDIO_DONE' });
    for (const l of 'CAT') round.dispatch({ type: 'LETTER', letter: l });
    round.dispatch({ type: 'SUBMIT' });
    expect(wrapper.classList.contains('ghost--bounce')).toBe(true);
  });
});

describe('GhostDisplay — Mystery view', () => {
  it('switches the view, hides the round message and the attempt, shows the Mystery display', () => {
    const { ghost, begin, attemptEl, mysteryEl } = rig();
    begin();
    expect(ghost.element.dataset['view']).toBe('mystery');
    const msg = ghost.element.querySelector('.lcd-text--dim') as HTMLElement;
    expect(msg.style.display).toBe('none');
    expect(attemptEl.style.display).toBe('none');
    expect(mysteryEl.hidden).toBe(false);
    expect(ghost.element.contains(mysteryEl)).toBe(true);
  });

  it('the stage class equals the wrong count for 0 to 6', () => {
    const { wrapper, begin, guess } = rig();
    begin('cat');
    expect(stageClass(wrapper)).toEqual(['ghost--stage-0']);
    const misses = 'qxzwvj';
    for (let n = 1; n <= 6; n += 1) {
      guess(misses[n - 1] ?? '');
      expect(stageClass(wrapper)).toEqual([`ghost--stage-${n.toString()}`]);
    }
  });

  it('a hit does not change the stage', () => {
    const { wrapper, begin, guess } = rig();
    begin('cat');
    guess('q');
    guess('c');
    expect(stageClass(wrapper)).toEqual(['ghost--stage-1']);
  });

  it('a solved round shows the cheering ghost and bounces when motion is allowed', () => {
    const { wrapper, begin, guess } = rig(false);
    begin('cat');
    guess('cat');
    expect(wrapper.classList.contains('ghost--cheer')).toBe(true);
    expect(wrapper.classList.contains('ghost--bounce')).toBe(true);
  });

  it('does not bounce under reduced motion, but still cheers', () => {
    const { wrapper, begin, guess } = rig(true);
    begin('cat');
    guess('cat');
    expect(wrapper.classList.contains('ghost--cheer')).toBe(true);
    expect(wrapper.classList.contains('ghost--bounce')).toBe(false);
  });

  it('never shakes or wobbles in a Mystery round', () => {
    const { wrapper, ghost, begin, guess } = rig(false);
    begin('cat');
    guess('qxzwvj');
    expect(wrapper.classList.contains('ghost--wobble')).toBe(false);
    expect(ghost.element.querySelector('.lcd-attempt--shake')).toBeNull();
  });

  it('the ghost face changes with the mood (a different SVG at stage 5)', () => {
    const { wrapper, begin, guess } = rig();
    begin('cat');
    const first = wrapper.innerHTML;
    guess('qxzwv');
    expect(wrapper.innerHTML).not.toBe(first);
  });

  it('goes back to the round view when the Mystery round is over', () => {
    const { ghost, wrapper, mystery, begin, guess } = rig();
    begin('a');
    guess('a');
    mystery.dispatch({ type: 'HOLD_DONE' });
    mystery.dispatch({ type: 'AUDIO_DONE' });
    expect(mystery.getState().phase).toBe('idle');
    expect(ghost.element.dataset['view']).toBe('round');
    expect(stageClass(wrapper)).toEqual([]);
    expect(wrapper.classList.contains('ghost--cheer')).toBe(false);
    const msg = ghost.element.querySelector('.lcd-text--dim') as HTMLElement;
    expect(msg.style.display).toBe('');
  });
});

describe('GhostDisplay — destroy', () => {
  it('removes both subscriptions and is safe twice', () => {
    const { ghost, begin } = rig();
    ghost.destroy();
    begin('cat');
    expect(ghost.element.dataset['view']).toBe('round'); // not updated any more
    expect(() => ghost.destroy()).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// quiet-autoplay: the LCD says how to hear the word (QA-2.3, QA-5.5, QA-7)
// ---------------------------------------------------------------------------

describe('GhostDisplay — quiet mode message', () => {
  function quietRig(getQuiet?: () => boolean) {
    const round = createRoundStore({
      playSfx: vi.fn(),
      speakWord: () => new Promise<void>(() => undefined),
      spellLetters: () => new Promise<void>(() => undefined),
      recordSrs: vi.fn(),
      scheduleTimer: () => () => undefined,
    });
    const mystery = createMysteryStore({
      playSfx: () => undefined,
      speakLetter: () => Promise.resolve(),
      speakWord: () => new Promise<void>(() => undefined),
      scheduleTimer: () => () => undefined,
    });
    const ghost = createGhostDisplay({
      store: round,
      mystery,
      mysteryEl: createMysteryDisplay({ mystery }),
      getReducedMotion: () => false,
      getRevealLetters: () => [],
      ...(getQuiet === undefined ? {} : { getQuiet }),
    });
    const text = (): string => ghost.element.querySelector('.lcd-text--dim')?.textContent ?? '';
    return { round, ghost, text };
  }

  /** The message of every phase of one Spell or Say It round, ending at the reveal. */
  function messages(getQuiet?: () => boolean, mode: 'spell' | 'say-it' = 'spell'): string[] {
    const { round, text } = quietRig(getQuiet);
    const out: string[] = [text()];
    round.dispatch({ type: 'START', entry: { word: 'cat' }, mode });
    out.push(text());
    round.dispatch({ type: 'AUDIO_DONE' });
    out.push(text());
    round.dispatch({ type: 'LETTER', letter: 'x' });
    round.dispatch({ type: 'SUBMIT' });
    out.push(text());
    round.dispatch({ type: 'FEEDBACK_DONE' });
    round.dispatch({ type: 'LETTER', letter: 'x' });
    round.dispatch({ type: 'SUBMIT' });
    out.push(text());
    return out;
  }

  it.each(['spell', 'say-it'] as const)('quiet: listening and typing say how to hear the word (%s)', (mode) => {
    const out = messages(() => true, mode);
    expect(out[1]).toBe('TAP REPLAY TO HEAR!');
    expect(out[2]).toBe('TAP REPLAY TO HEAR!');
  });

  it('quiet: the other phases keep their message', () => {
    const quiet = messages(() => true);
    expect(quiet[0]).toBe('READY?');
    expect(quiet[3]).toBe('TRY AGAIN!');
    expect(quiet[4]).toBe('THE WORD IS:');
  });

  it('the hint is short enough for one LCD line at 320 px (at most 20 characters)', () => {
    expect('TAP REPLAY TO HEAR!'.length).toBeLessThanOrEqual(20);
  });

  it.each(['spell', 'say-it'] as const)('not quiet, or no getQuiet: the old messages (%s)', (mode) => {
    const never = messages(undefined, mode);
    const off = messages(() => false, mode);
    expect(off).toEqual(never);
    expect(never).toEqual([
      'READY?',
      mode === 'spell' ? 'LISTEN...' : 'LISTEN UP!',
      mode === 'spell' ? 'SPELL IT!' : 'TYPE IT!',
      'TRY AGAIN!',
      'THE WORD IS:',
    ]);
  });

  it('follows a change of the setting at the next render, in the same round (QA-5.5)', () => {
    let quiet = false;
    const { round, ghost, text } = quietRig(() => quiet);
    round.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    round.dispatch({ type: 'AUDIO_DONE' });
    expect(text()).toBe('SPELL IT!');
    quiet = true;
    ghost.triggerRevealUpdate();
    expect(text()).toBe('TAP REPLAY TO HEAR!');
    quiet = false;
    ghost.triggerRevealUpdate();
    expect(text()).toBe('SPELL IT!');
  });
});
