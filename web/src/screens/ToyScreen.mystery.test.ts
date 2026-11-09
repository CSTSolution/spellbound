// @vitest-environment happy-dom
/**
 * ToyScreen.mystery.test.ts — Mystery Word on the toy screen, with fakes:
 * a fake practice engine with spies, a fake audio engine, fake timers and a
 * seeded random source. No network, no real audio, no IndexedDB.
 *
 * Refs: MYST-1.2, MYST-2, MYST-7, MYST-8, MYST-9.5, MYST-10, MYST-11.3 (as changed by
 * mode-switch-now), MYST-15.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoundStore } from '../store/round.js';
import { createSettingsStore } from '../store/settings.js';
import { mountToyScreen } from './ToyScreen.js';
import type { AudioEngine } from '../audio/engine.js';
import type { PracticeEngine } from '../store/practice.js';
import type { GameMode, WordEntry, WordPack } from '../../../shared/types/index.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Words of different lengths, so the number of cells tells which word is played. */
const PACK: WordPack = {
  id: 'test',
  title: 'Test pack',
  ageRange: { min: 6, max: 10 },
  words: [
    { word: 'cat', audioUrl: '/audio/words/cat.mp3' },
    { word: 'horse', audioUrl: '/audio/words/horse.mp3' },
    { word: 'pumpkin', audioUrl: '/audio/words/pumpkin.mp3' },
  ],
};
const BY_LENGTH: Record<number, string> = { 3: 'cat', 5: 'horse', 7: 'pumpkin' };

/** Letters that are in none of the words above. */
const MISSES = ['q', 'x', 'z', 'j', 'v', 'w'];

function makePractice() {
  return {
    loadPack: vi.fn((_id: string): Promise<void> => Promise.resolve()),
    next: vi.fn(
      (words: readonly string[], last: string | null): string | null =>
        words.find((w) => w !== last) ?? words[0] ?? null,
    ),
    record: vi.fn(),
    deletePack: vi.fn(),
  } satisfies PracticeEngine;
}

function makeEngine() {
  const play = vi.fn();
  const playLetter = vi.fn<(letter: string) => Promise<boolean>>().mockResolvedValue(true);
  const speakEntry = vi
    .fn<(entry: WordEntry, opts?: { isCurrent?: () => boolean }) => Promise<'audio' | 'speech' | 'none'>>()
    .mockResolvedValue('audio');
  const playWord = vi.fn<(word: string) => Promise<boolean>>().mockResolvedValue(true);
  const stopVoice = vi.fn();
  const engine = {
    play,
    playWord,
    playLetter,
    playLetterSequence: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    speakEntry,
    stopVoice,
    setQuiet: vi.fn(),
    isQuiet: false,
    onError: undefined,
  } as unknown as AudioEngine;
  return { engine, play, playLetter, speakEntry, playWord, stopVoice };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
}

function press(key: string): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}

type RigOptions = {
  mode?: GameMode;
  reducedMotion?: boolean;
  quietMode?: boolean;
  pack?: WordPack;
  random?: () => number;
};

async function makeRig(opts: RigOptions = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);

  const e = makeEngine();
  const practice = makePractice();

  const mem = new Map<string, string>();
  if (opts.reducedMotion !== undefined) mem.set('spellbound-reduced-motion', String(opts.reducedMotion));
  if (opts.quietMode !== undefined) mem.set('spellbound-quiet', String(opts.quietMode));
  const settings = createSettingsStore(
    { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) },
    null,
  );

  const spellWord = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  const store = createRoundStore({
    playSfx: vi.fn(),
    speakWord: spellWord,
    spellLetters: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
    recordSrs: vi.fn(),
    scheduleTimer: (ms, event, dispatch) => {
      const id = setTimeout(() => dispatch(event), ms);
      return () => clearTimeout(id);
    },
  });
  if (opts.mode !== undefined) store.dispatch({ type: 'SET_MODE', mode: opts.mode });

  const teardown = mountToyScreen(container, store, e.engine, opts.pack ?? PACK, settings, practice, {
    showSplash: false,
    random: opts.random ?? (() => 0),
  });
  await flush();

  const strip = (): HTMLElement => container.querySelector('.lcd-strip') as HTMLElement;
  const cells = (): HTMLElement[] => Array.from(container.querySelectorAll<HTMLElement>('.mystery-cell'));
  const announcement = (): string => container.querySelector('.mystery-announcement')?.textContent ?? '';
  const currentWord = (): string => BY_LENGTH[cells().length] ?? '';
  const guess = (letters: string): void => {
    for (const l of letters) press(l);
  };
  const solve = (): void => guess([...new Set(currentWord())].join(''));
  const missAll = (): void => guess(MISSES.join(''));
  const click = (label: string): void => {
    (container.querySelector(`[aria-label^="${label}"]`) as HTMLButtonElement).click();
  };

  return { container, store, settings, practice, teardown, ...e, strip, cells, announcement, currentWord, guess, solve, missAll, click };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
  delete document.documentElement.dataset['reducedMotion'];
  delete document.documentElement.dataset['dyslexiaFont'];
});

// ---------------------------------------------------------------------------
// Starting a round
// ---------------------------------------------------------------------------

describe('a Mystery round starts', () => {
  it('the first round after the start is a Mystery round when the mode is mystery', async () => {
    const r = await makeRig({ mode: 'mystery' });
    expect(r.strip().dataset['view']).toBe('mystery');
    expect(r.cells().length).toBeGreaterThan(0);
    expect(r.cells().every((c) => c.classList.contains('mystery-cell--blank'))).toBe(true);
    expect(r.announcement()).toMatch(/^New word\. \d letters: blank/);
    expect(r.store.getState().phase).toBe('idle'); // the round store does not run it
    expect(r.store.getState().mode).toBe('mystery');
    r.teardown();
  });

  it('does not say the word and plays no letter clip at the start', async () => {
    const r = await makeRig({ mode: 'mystery' });
    expect(r.speakEntry).not.toHaveBeenCalled();
    expect(r.playLetter).not.toHaveBeenCalled();
    expect(r.play).not.toHaveBeenCalled();
    r.teardown();
  });

  it('draws the words from a bag: every word once before any repeats', async () => {
    const r = await makeRig({ mode: 'mystery' });
    const seen: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      seen.push(r.currentWord());
      r.solve();
      await vi.advanceTimersByTimeAsync(2000);
    }
    expect(seen.slice(0, 3).sort()).toEqual(['cat', 'horse', 'pumpkin']);
    expect(seen.slice(3, 6).sort()).toEqual(['cat', 'horse', 'pumpkin']);
    for (let i = 1; i < seen.length; i += 1) expect(seen[i]).not.toBe(seen[i - 1]);
    r.teardown();
  });

  it('a pack with no playable word starts no round and does not throw', async () => {
    const pack: WordPack = { ...PACK, words: [{ word: '123' }, { word: "'-'" }] };
    const r = await makeRig({ mode: 'mystery', pack });
    expect(r.strip().dataset['view']).toBe('round');
    expect(r.cells()).toHaveLength(0);
    expect(r.practice.next).not.toHaveBeenCalled();
    r.teardown();
  });
});

// ---------------------------------------------------------------------------
// Guessing
// ---------------------------------------------------------------------------

describe('guessing', () => {
  it('a hit shows the letter, plays the found sound and says the letter', async () => {
    const r = await makeRig({ mode: 'mystery' });
    const word = r.currentWord();
    const letter = word.charAt(0);
    press(letter);
    expect(r.cells().some((c) => c.classList.contains('mystery-cell--found'))).toBe(true);
    expect(r.play).toHaveBeenCalledWith('found');
    expect(r.playLetter).toHaveBeenCalledWith(letter);
    expect(r.speakEntry).not.toHaveBeenCalled();
    r.teardown();
  });

  it('a miss plays the gentle sound, says no letter and lists the letter', async () => {
    const r = await makeRig({ mode: 'mystery' });
    press('q');
    expect(r.play).toHaveBeenCalledWith('spook');
    expect(r.playLetter).not.toHaveBeenCalled();
    expect(r.announcement()).toContain('Not in the word: Q');
    expect(r.container.querySelector('.mystery-left')?.textContent).toBe('TRIES LEFT: 5');
    r.teardown();
  });

  it('a repeated guess changes nothing and plays nothing', async () => {
    const r = await makeRig({ mode: 'mystery' });
    press('q');
    const calls = r.play.mock.calls.length;
    const text = r.announcement();
    press('q');
    press('Q');
    expect(r.play.mock.calls.length).toBe(calls);
    expect(r.announcement()).toBe(text);
    r.teardown();
  });

  it('plays no key click for a letter in this mode', async () => {
    const r = await makeRig({ mode: 'mystery' });
    press('q');
    press(r.currentWord().charAt(0));
    expect(r.play.mock.calls.map((c) => c[0])).not.toContain('key-click');
    r.teardown();
  });

  it('a key that is not a letter does nothing', async () => {
    const r = await makeRig({ mode: 'mystery' });
    const text = r.announcement();
    press('1');
    press('Tab');
    press('é');
    expect(r.announcement()).toBe(text);
    expect(r.play).not.toHaveBeenCalled();
    r.teardown();
  });

  it('Backspace and Enter do nothing: no sound, no change', async () => {
    const r = await makeRig({ mode: 'mystery' });
    press('q');
    const text = r.announcement();
    const calls = r.play.mock.calls.length;
    const roundState = r.store.getState();
    press('Backspace');
    press('Enter');
    expect(r.announcement()).toBe(text);
    expect(r.play.mock.calls.length).toBe(calls);
    expect(r.store.getState()).toBe(roundState);
    r.teardown();
  });

  it('the on-screen keys work the same: a tried key is aria-disabled and a repeat does nothing', async () => {
    const r = await makeRig({ mode: 'mystery' });
    const key = r.container.querySelector('[data-letter="Q"]') as HTMLButtonElement;
    key.click();
    expect(key.getAttribute('aria-disabled')).toBe('true');
    expect(key.getAttribute('aria-label')).toBe('letter Q, not in the word');
    const calls = r.play.mock.calls.length;
    key.click();
    expect(r.play.mock.calls.length).toBe(calls);
    r.teardown();
  });
});

// ---------------------------------------------------------------------------
// The end of a round
// ---------------------------------------------------------------------------

describe('a solved round', () => {
  it('cheers, says the word, and the next word starts after the hold and the voice', async () => {
    const r = await makeRig({ mode: 'mystery' });
    const word = r.currentWord();
    r.solve();
    expect(r.play).toHaveBeenCalledWith('correct');
    expect(r.announcement()).toBe(`You found it! The word is ${word}.`);
    expect(r.speakEntry).toHaveBeenCalledOnce();
    expect(r.speakEntry.mock.calls[0]?.[0].word).toBe(word);
    const hearIt = r.container.querySelector('.replay-btn');
    expect(hearIt?.hasAttribute('hidden')).toBe(false); // keeps its space (MYST-18.5)
    expect(hearIt?.classList.contains('no-show')).toBe(true);

    await vi.advanceTimersByTimeAsync(1999);
    expect(r.announcement()).toContain('You found it!'); // still held
    await vi.advanceTimersByTimeAsync(1);
    expect(r.announcement()).toMatch(/^New word\./);
    expect(r.currentWord()).not.toBe(word);
    r.teardown();
  });

  it('waits for a slow voice before the next word', async () => {
    const r = await makeRig({ mode: 'mystery' });
    let finish: () => void = () => undefined;
    r.speakEntry.mockImplementation(
      () =>
        new Promise<'audio'>((resolve) => {
          finish = () => resolve('audio');
        }),
    );
    r.solve();
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.announcement()).toContain('You found it!'); // the voice is not done
    finish();
    await flush();
    expect(r.announcement()).toMatch(/^New word\./);
    r.teardown();
  });

  it('a custom word goes to speakEntry (no recorded clip)', async () => {
    const pack: WordPack = { ...PACK, id: 'custom-0123456789ab', kind: 'custom', words: [{ word: 'ghost' }] };
    const r = await makeRig({ mode: 'mystery', pack });
    for (const l of 'ghost') press(l);
    expect(r.speakEntry).toHaveBeenCalledOnce();
    expect(r.speakEntry.mock.calls[0]?.[0]).toEqual({ word: 'ghost' });
    expect(r.playWord).not.toHaveBeenCalled();
    r.teardown();
  });
});

describe('a round that is not solved', () => {
  it('plays the reveal sound, shows the missing cells 120 ms apart, then says the word and goes on', async () => {
    const r = await makeRig({ mode: 'mystery' });
    const word = r.currentWord();
    const n = word.length;
    r.missAll();
    expect(r.play).toHaveBeenCalledWith('reveal');
    expect(r.announcement()).toBe(`The word was ${word}. Missing letters: ${[...new Set(word)].join(', ').toUpperCase()}.`);
    expect(r.container.querySelector('.mystery-message')?.textContent).toBe('THE WORD WAS');
    expect(r.container.querySelectorAll('.mystery-cell--shown')).toHaveLength(0);
    expect(r.speakEntry).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(120);
    expect(r.container.querySelectorAll('.mystery-cell--shown')).toHaveLength(1);
    // Cells appear left to right.
    expect(r.cells()[0]?.classList.contains('mystery-cell--shown')).toBe(true);

    await vi.advanceTimersByTimeAsync(120 * (n - 2));
    expect(r.speakEntry).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(120);
    expect(r.container.querySelectorAll('.mystery-cell--shown')).toHaveLength(n);
    expect(r.speakEntry).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(2000);
    expect(r.announcement()).toMatch(/^New word\./);
    r.teardown();
  });

  it('shows every missing cell at once with reduced motion', async () => {
    const r = await makeRig({ mode: 'mystery', reducedMotion: true });
    const n = r.currentWord().length;
    r.missAll();
    expect(r.container.querySelectorAll('.mystery-cell--shown')).toHaveLength(n);
    expect(r.speakEntry).toHaveBeenCalledOnce();
    r.teardown();
  });

  it('the wording is kind: no loss or harm words anywhere on the LCD', async () => {
    const r = await makeRig({ mode: 'mystery' });
    r.missAll();
    await vi.advanceTimersByTimeAsync(120 * 10);
    const text = r.strip().textContent ?? '';
    expect(text).not.toMatch(/\b(lost|lose|game over|dead|die|hang)\b/i);
    r.teardown();
  });
});

// ---------------------------------------------------------------------------
// Hear it
// ---------------------------------------------------------------------------

describe('Hear it', () => {
  it('Space says the whole word through speakEntry and changes nothing', async () => {
    const r = await makeRig({ mode: 'mystery' });
    press('q');
    const text = r.announcement();
    const word = r.currentWord();
    press(' ');
    expect(r.speakEntry).toHaveBeenCalledOnce();
    expect(r.speakEntry.mock.calls[0]?.[0].word).toBe(word);
    expect(r.announcement()).toBe(text);
    press(' ');
    press(' ');
    expect(r.speakEntry).toHaveBeenCalledTimes(3); // no limit
    expect(r.container.querySelector('.mystery-left')?.textContent).toBe('TRIES LEFT: 5');
    r.teardown();
  });

  it('the Hear it button does the same', async () => {
    const r = await makeRig({ mode: 'mystery' });
    const btn = r.container.querySelector('.replay-btn') as HTMLButtonElement;
    expect(btn.getAttribute('aria-label')).toBe('Hear the word (Space)');
    btn.click();
    expect(r.speakEntry).toHaveBeenCalledOnce();
    r.teardown();
  });

  it('Space after the round has ended does nothing', async () => {
    const r = await makeRig({ mode: 'mystery' });
    r.solve();
    const calls = r.speakEntry.mock.calls.length; // the end-of-round word
    press(' ');
    expect(r.speakEntry.mock.calls.length).toBe(calls);
    r.teardown();
  });
});

describe('quiet mode', () => {
  it('does not say the word by itself at the end, and still ends the round', async () => {
    const r = await makeRig({ mode: 'mystery', quietMode: true });
    r.solve();
    expect(r.speakEntry).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(r.announcement()).toMatch(/^New word\./);
    r.teardown();
  });

  it('still says the word for Hear it and Space, and the letter for a key press', async () => {
    const r = await makeRig({ mode: 'mystery', quietMode: true });
    press(r.currentWord().charAt(0));
    expect(r.playLetter).toHaveBeenCalledOnce();
    press(' ');
    expect(r.speakEntry).toHaveBeenCalledOnce();
    r.teardown();
  });
});

// ---------------------------------------------------------------------------
// Progress is not touched
// ---------------------------------------------------------------------------

describe('progress is not touched', () => {
  it('never calls practice.next or practice.record over solved and unsolved rounds', async () => {
    const r = await makeRig({ mode: 'mystery' });
    r.solve();
    await vi.advanceTimersByTimeAsync(2000);
    r.missAll();
    await vi.advanceTimersByTimeAsync(120 * 10 + 2000);
    r.solve();
    await vi.advanceTimersByTimeAsync(2000);
    expect(r.practice.next).not.toHaveBeenCalled();
    expect(r.practice.record).not.toHaveBeenCalled();
    expect(r.practice.deletePack).not.toHaveBeenCalled();
    r.teardown();
  });
});

// ---------------------------------------------------------------------------
// Switching modes (changed by mode-switch-now: a tap switches at once while a
// word is heard or typed; during an outcome it waits. More in
// ToyScreen.switch.test.ts.)
// ---------------------------------------------------------------------------

describe('switching modes', () => {
  it('choosing Mystery during a Spell round switches at once and drops the word', async () => {
    const r = await makeRig({ mode: 'spell' });
    expect(r.store.getState().phase).toBe('typing');
    r.click('Mystery mode');
    expect(r.strip().dataset['view']).toBe('mystery'); // no waiting for the word to end
    expect(r.cells().length).toBeGreaterThan(0);
    expect(r.store.getState().mode).toBe('mystery');
    expect(r.store.getState().pendingMode).toBeNull();
    expect(r.store.getState().phase).toBe('idle');
    expect(r.practice.next).toHaveBeenCalledTimes(1); // only for the dropped Spell round
    expect(r.practice.record).not.toHaveBeenCalled();
    r.teardown();
  });

  it('choosing Mystery while the Spell outcome shows waits, and applies at the next word', async () => {
    const r = await makeRig({ mode: 'spell' });
    const word = r.store.getState().target?.word ?? '';
    for (const l of word) press(l);
    press('Enter');
    expect(r.store.getState().phase).toBe('feedback-correct');
    r.click('Mystery mode');
    expect(r.store.getState().pendingMode).toBe('mystery');
    expect(r.strip().dataset['view']).toBe('round'); // the outcome finishes first
    await vi.advanceTimersByTimeAsync(2000);

    expect(r.strip().dataset['view']).toBe('mystery');
    expect(r.store.getState().mode).toBe('mystery');
    expect(r.store.getState().pendingMode).toBeNull();
    expect(r.store.getState().phase).toBe('idle');
    expect(r.practice.next).toHaveBeenCalledTimes(1);
    r.teardown();
  });

  it('choosing Say It during a Mystery round switches at once', async () => {
    const r = await makeRig({ mode: 'mystery' });
    r.click('Say It mode');
    expect(r.strip().dataset['view']).toBe('round');
    expect(r.store.getState().mode).toBe('say-it');
    expect(['listening', 'typing']).toContain(r.store.getState().phase);
    expect(r.practice.next).toHaveBeenCalledTimes(1);
    expect(r.stopVoice).toHaveBeenCalledTimes(1);
    r.teardown();
  });

  it('choosing Spell during a Mystery round switches at once, and the old reveal timers are gone', async () => {
    const r = await makeRig({ mode: 'mystery' });
    r.click('Spell mode');
    expect(r.strip().dataset['view']).toBe('round');
    expect(r.store.getState().mode).toBe('spell');
    expect(r.practice.next).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.practice.next).toHaveBeenCalledTimes(1); // nothing started a second round
    r.teardown();
  });

  it('choosing Spell while the Mystery outcome shows waits, then applies', async () => {
    const r = await makeRig({ mode: 'mystery' });
    r.missAll();
    r.click('Spell mode');
    expect(r.strip().dataset['view']).toBe('mystery'); // the reveal goes on
    await vi.advanceTimersByTimeAsync(120 * 10 + 2000);
    expect(r.strip().dataset['view']).toBe('round');
    expect(r.store.getState().mode).toBe('spell');
    expect(r.practice.next).toHaveBeenCalledTimes(1);
    r.teardown();
  });

  it('choosing Mystery again after Spell leaves a Mystery round, and one Spell word was asked for', async () => {
    const r = await makeRig({ mode: 'mystery' });
    r.click('Spell mode');
    r.click('Mystery mode');
    expect(r.strip().dataset['view']).toBe('mystery');
    r.solve();
    await vi.advanceTimersByTimeAsync(2000);
    expect(r.strip().dataset['view']).toBe('mystery');
    expect(r.practice.next).toHaveBeenCalledTimes(1); // the dropped Spell word only
    r.teardown();
  });

  it('Spell is unchanged: a letter plays the key click and Backspace still deletes', async () => {
    const r = await makeRig({ mode: 'spell' });
    press('c');
    press('Backspace');
    expect(r.store.getState().attempt).toBe('');
    expect(r.play).toHaveBeenCalledWith('key-click');
    r.teardown();
  });
});

// ---------------------------------------------------------------------------
// Teardown
// ---------------------------------------------------------------------------

describe('teardown', () => {
  it('leaves no timer pending, even in the middle of a reveal, and a late voice does nothing', async () => {
    const r = await makeRig({ mode: 'mystery' });
    let finish: () => void = () => undefined;
    r.speakEntry.mockImplementation(
      () =>
        new Promise<'audio'>((resolve) => {
          finish = () => resolve('audio');
        }),
    );
    r.solve(); // a hold timer and a voice are pending
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    r.teardown();
    expect(vi.getTimerCount()).toBe(0);

    const playCalls = r.play.mock.calls.length;
    finish();
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.play.mock.calls.length).toBe(playCalls);
    expect(r.container.querySelector('.toy-screen')).toBeNull();
  });

  it('a teardown in the middle of a six-miss reveal leaves no timer', async () => {
    const r = await makeRig({ mode: 'mystery' });
    r.missAll();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    r.teardown();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keys pressed after the teardown do nothing', async () => {
    const r = await makeRig({ mode: 'mystery' });
    r.teardown();
    press('q');
    expect(r.play).not.toHaveBeenCalled();
  });
});
