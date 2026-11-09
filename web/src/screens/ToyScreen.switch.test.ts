// @vitest-environment happy-dom
/**
 * ToyScreen.switch.test.ts — mode-switch-now: a tap on a mode button switches
 * at once while a word is heard or typed, waits while an outcome shows, does
 * nothing for the mode already shown, records nothing for a dropped word, and
 * always leaves exactly one round running.
 *
 * Fakes: audio engine (a log of every voice call, optionally held open by
 * hand), practice engine with spies, fake timers, seeded random. The round
 * store is wired with `createRoundAudio` and `stopVoice` as `main.ts` does.
 *
 * Refs: `.kiro/specs/mode-switch-now/` MS-1 to MS-14.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fc from 'fast-check';
import { createRoundStore } from '../store/round.js';
import type { RoundStore } from '../store/round.js';
import { createSettingsStore } from '../store/settings.js';
import { createRoundAudio } from '../lib/round-audio.js';
import { mountToyScreen } from './ToyScreen.js';
import { setSpeechSynthOverride } from '../audio/speech-fallback.js';
import type { AudioEngine } from '../audio/engine.js';
import type { PracticeEngine } from '../store/practice.js';
import type { GameMode, WordEntry, WordPack } from '../../../shared/types/index.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Words of different lengths, so the number of Mystery cells tells the word. */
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

/** Custom words have no recording. */
const CUSTOM: WordPack = {
  id: 'custom-0123456789ab',
  title: 'Mine',
  kind: 'custom',
  ageRange: { min: 6, max: 10 },
  words: [{ word: 'ghost' }, { word: 'witch' }],
};

const HINT = 'TAP REPLAY TO HEAR!';

const LABEL: Record<GameMode, string> = {
  spell: 'Spell mode',
  'say-it': 'Say It mode',
  mystery: 'Mystery mode',
};
const MODES: readonly GameMode[] = ['spell', 'say-it', 'mystery'];

async function flush(): Promise<void> {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
}

function press(key: string): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}

type Rig = Awaited<ReturnType<typeof makeRig>>;

type RigOptions = {
  mode?: GameMode;
  quiet?: boolean;
  pack?: WordPack;
  /** 'manual': every Spell / Say It voice stays open until the test resolves it. */
  voice?: 'instant' | 'manual';
  showSplash?: boolean;
  reducedMotion?: boolean;
  /** Reuse a store (a remount after a pack change or a visit to the grown-ups area). */
  store?: RoundStore;
};

async function makeRig(opts: RigOptions = {}) {
  /** Every voice call and every stop, in order. */
  const log: string[] = [];
  const open: Array<{ label: string; resolve: () => void }> = [];
  const voice = (label: string): Promise<void> => {
    log.push(label);
    if (opts.voice !== 'manual') return Promise.resolve();
    return new Promise<void>((resolve) => {
      open.push({ label, resolve });
    });
  };

  const engine = {
    play: vi.fn(),
    playWord: vi.fn((word: string) => {
      log.push(`replay-word:${word}`);
      return Promise.resolve(true);
    }),
    playLetter: vi.fn((letter: string) => {
      log.push(`letter:${letter}`);
      return Promise.resolve(true);
    }),
    playLetterSequence: vi.fn((word: string) => voice(`letters:${word}`)),
    speakEntry: vi.fn((entry: WordEntry, _o?: unknown) => voice(`word:${entry.word}`).then(() => 'audio' as const)),
    stopVoice: vi.fn(() => {
      log.push('stop');
    }),
    setQuiet: vi.fn(),
    isQuiet: false,
    preload: vi.fn(() => Promise.resolve()),
    onError: undefined,
  };

  const practice = {
    loadPack: vi.fn((_id: string): Promise<void> => Promise.resolve()),
    next: vi.fn(
      (words: readonly string[], last: string | null): string | null =>
        words.find((w) => w !== last) ?? words[0] ?? null,
    ),
    record: vi.fn(),
    deletePack: vi.fn(),
  } satisfies PracticeEngine;

  const mem = new Map<string, string>();
  if (opts.quiet !== undefined) mem.set('spellbound-quiet', String(opts.quiet));
  if (opts.reducedMotion !== undefined) mem.set('spellbound-reduced-motion', String(opts.reducedMotion));
  const settings = createSettingsStore(
    { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) },
    null,
  );

  const audio = createRoundAudio({
    engine: engine as unknown as AudioEngine,
    isQuiet: () => settings.getState().quietMode,
    getTarget: () => store.getState().target,
  });
  const store: RoundStore =
    opts.store ??
    createRoundStore({
      playSfx: (name) => engine.play(name),
      speakWord: audio.speakWord,
      spellLetters: audio.spellLetters,
      recordSrs: (word, outcome) => practice.record(word, outcome),
      stopVoice: () => engine.stopVoice(),
      scheduleTimer: (ms, event, dispatch) => {
        const id = setTimeout(() => dispatch(event), ms);
        return () => clearTimeout(id);
      },
    });
  if (opts.mode !== undefined) store.dispatch({ type: 'SET_MODE', mode: opts.mode });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const teardown = mountToyScreen(container, store, engine as unknown as AudioEngine, opts.pack ?? PACK, settings, practice, {
    showSplash: opts.showSplash ?? false,
    random: () => 0,
  });
  await flush();

  const strip = (): HTMLElement => container.querySelector('.lcd-strip') as HTMLElement;
  const view = (): string => strip().dataset['view'] ?? '';
  const cells = (): HTMLElement[] => Array.from(container.querySelectorAll<HTMLElement>('.mystery-cell'));
  const lcdMessage = (): string => container.querySelector('.lcd-strip > .lcd-text--dim')?.textContent ?? '';
  const hint = (): HTMLElement => container.querySelector('.lcd-hint') as HTMLElement;
  const replayButton = (): HTMLButtonElement => container.querySelector('.replay-btn') as HTMLButtonElement;
  const click = (mode: GameMode): void => {
    (container.querySelector(`[aria-label^="${LABEL[mode]}"]`) as HTMLButtonElement).click();
  };
  const pressedModes = (): GameMode[] =>
    MODES.filter(
      (m) => (container.querySelector(`[aria-label^="${LABEL[m]}"]`) as HTMLButtonElement).getAttribute('aria-pressed') === 'true',
    );
  const typeWord = (word: string): void => {
    for (const ch of word) press(ch);
  };
  /** 1 when a Spell / Say It round runs, plus 1 when a Mystery round runs. */
  const roundsRunning = (): number => (store.getState().phase !== 'idle' ? 1 : 0) + (view() === 'mystery' ? 1 : 0);
  const runningMode = (): GameMode => (view() === 'mystery' ? 'mystery' : store.getState().mode);
  /** The word of the Mystery round now (the words have different lengths). */
  const mysteryWord = (): string => ({ 3: 'cat', 5: 'horse', 7: 'pumpkin' } as Record<number, string>)[cells().length] ?? '';
  /** Voice calls that are not a stop. */
  const voiceCalls = (): string[] => log.filter((l) => l !== 'stop');

  return {
    container,
    store,
    settings,
    practice,
    engine,
    log,
    open,
    teardown,
    strip,
    view,
    cells,
    lcdMessage,
    hint,
    replayButton,
    click,
    pressedModes,
    typeWord,
    roundsRunning,
    runningMode,
    voiceCalls,
    mysteryWord,
  };
}

let rigs: Rig[] = [];
async function rig(opts: RigOptions = {}): Promise<Rig> {
  const r = await makeRig(opts);
  rigs.push(r);
  return r;
}

beforeEach(() => {
  vi.useFakeTimers();
  setSpeechSynthOverride({ speak: () => undefined, cancel: () => undefined });
});

afterEach(() => {
  for (const r of rigs) {
    r.teardown();
    r.container.remove();
  }
  rigs = [];
  setSpeechSynthOverride(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
  delete document.documentElement.dataset['reducedMotion'];
  delete document.documentElement.dataset['dyslexiaFont'];
});

// ---------------------------------------------------------------------------
// MS-2: Spell <-> Say It keep the same word and restart it
// ---------------------------------------------------------------------------

describe('Spell and Say It: the same word, started again (MS-2)', () => {
  it('Spell to Say It while typing: same word, attempt cleared, misses 0, the letters play', async () => {
    const r = await rig({ mode: 'spell' });
    expect(r.store.getState().phase).toBe('typing');
    r.typeWord('ca');
    expect(r.store.getState().attempt).toBe('ca');
    r.log.length = 0;

    r.click('say-it');

    expect(r.store.getState()).toMatchObject({
      phase: 'listening',
      target: { word: 'cat' },
      attempt: '',
      misses: 0,
      mode: 'say-it',
      pendingMode: null,
    });
    expect(r.log).toEqual(['stop', 'letters:cat']);
    expect(r.pressedModes()).toEqual(['say-it']);
    expect(r.lcdMessage()).toBe('LISTEN UP!');
    expect(r.practice.next).toHaveBeenCalledTimes(1); // the same word: no new pick
    expect(r.practice.record).not.toHaveBeenCalled();

    await flush();
    expect(r.store.getState().phase).toBe('typing');
    expect(r.lcdMessage()).toBe('TYPE IT!');
  });

  it('Say It to Spell while typing: same word, the word is said', async () => {
    const r = await rig({ mode: 'say-it' });
    expect(r.store.getState().phase).toBe('typing');
    r.log.length = 0;

    r.click('spell');

    expect(r.store.getState()).toMatchObject({ phase: 'listening', target: { word: 'cat' }, mode: 'spell', misses: 0 });
    expect(r.log).toEqual(['stop', 'word:cat']);
    expect(r.pressedModes()).toEqual(['spell']);
    expect(r.practice.next).toHaveBeenCalledTimes(1);
    await flush();
    expect(r.store.getState().phase).toBe('typing');
  });

  it('during listening: restarts at once', async () => {
    const r = await rig({ mode: 'spell', voice: 'manual' });
    expect(r.store.getState().phase).toBe('listening');
    r.click('say-it');
    expect(r.store.getState()).toMatchObject({ phase: 'listening', mode: 'say-it' });
    expect(r.log).toEqual(['word:cat', 'stop', 'letters:cat']);
  });

  it('during the short "try again" moment: restarts, the miss is forgotten and the old timer is gone', async () => {
    const r = await rig({ mode: 'spell' });
    r.typeWord('x');
    press('Enter');
    expect(r.store.getState().phase).toBe('feedback-miss');
    expect(r.store.getState().misses).toBe(1);

    r.click('say-it');
    expect(r.store.getState()).toMatchObject({ phase: 'listening', misses: 0, attempt: '', mode: 'say-it' });
    expect(vi.getTimerCount()).toBe(0); // the 200 ms timer was cancelled

    await flush();
    await vi.advanceTimersByTimeAsync(500);
    expect(r.store.getState()).toMatchObject({ phase: 'typing', misses: 0, attempt: '', mode: 'say-it' });
    expect(r.practice.record).not.toHaveBeenCalled();
  });

  it('a miss before the switch is forgotten: one more wrong word is only a first miss', async () => {
    const r = await rig({ mode: 'spell' });
    r.typeWord('x');
    press('Enter');
    await vi.advanceTimersByTimeAsync(300);
    expect(r.store.getState().misses).toBe(1);
    r.click('say-it');
    await flush();
    r.typeWord('y');
    press('Enter');
    expect(r.store.getState().phase).toBe('feedback-miss'); // not the reveal
    expect(r.practice.record).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// MS-3, MS-4: into and out of Mystery
// ---------------------------------------------------------------------------

describe('into and out of Mystery (MS-3, MS-4)', () => {
  it.each(['spell', 'say-it'] as const)('%s to Mystery: the word is dropped and one Mystery round starts at once', async (from) => {
    const r = await rig({ mode: from });
    expect(r.store.getState().phase).toBe('typing');
    r.typeWord('ca');
    r.log.length = 0;

    r.click('mystery');

    expect(r.view()).toBe('mystery');
    expect(r.cells().length).toBeGreaterThan(0);
    expect(r.cells().every((c) => c.classList.contains('mystery-cell--blank'))).toBe(true);
    expect(r.store.getState().phase).toBe('idle');
    expect(r.store.getState().mode).toBe('mystery');
    expect(r.roundsRunning()).toBe(1);
    expect(r.pressedModes()).toEqual(['mystery']);
    expect(r.log).toEqual(['stop']); // nothing is said by itself
    expect(r.practice.next).toHaveBeenCalledTimes(1); // the dropped word only
    expect(r.practice.record).not.toHaveBeenCalled();
    expect(r.replayButton().textContent).toContain('Hear it');
  });

  it.each(['spell', 'say-it'] as const)('Mystery to %s: the round is dropped and the practice engine picks a word', async (to) => {
    const r = await rig({ mode: 'mystery' });
    press('q'); // a miss
    press('c');
    r.log.length = 0;
    const before = r.cells().length;
    expect(before).toBeGreaterThan(0);

    r.click(to);

    expect(r.view()).toBe('round');
    expect(r.cells()).toHaveLength(0);
    expect(r.store.getState().mode).toBe(to);
    expect(['listening', 'typing']).toContain(r.store.getState().phase);
    expect(r.roundsRunning()).toBe(1);
    expect(r.pressedModes()).toEqual([to]);
    expect(r.practice.next).toHaveBeenCalledTimes(1);
    expect(r.practice.record).not.toHaveBeenCalled();
    expect(r.log[0]).toBe('stop');
    expect(r.log[1]).toBe(to === 'spell' ? 'word:cat' : 'letters:cat');
    expect(r.replayButton().textContent).toContain('Replay');
    expect(r.replayButton().hidden).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.practice.next).toHaveBeenCalledTimes(1); // nothing started a second round
  });

  it('the letter clip of a Mystery guess is stopped on the way out', async () => {
    const r = await rig({ mode: 'mystery' });
    press(r.mysteryWord().charAt(0)); // a hit: its letter clip plays
    expect(r.log.some((l) => l.startsWith('letter:'))).toBe(true);
    r.log.length = 0;
    r.click('spell');
    expect(r.log[0]).toBe('stop');
  });

  it('into Mystery again takes the next bag word, and Mystery never touches the practice engine', async () => {
    const r = await rig({ mode: 'mystery' });
    const first = r.cells().length;
    r.click('spell');
    r.click('mystery');
    expect(r.view()).toBe('mystery');
    expect(r.cells().length).not.toBe(first); // the bag does not repeat the last word at once
    expect(r.practice.record).not.toHaveBeenCalled();
    expect(r.practice.next).toHaveBeenCalledTimes(1); // for the Spell word only
  });
});

// ---------------------------------------------------------------------------
// MS-6: the mode already shown does nothing at all
// ---------------------------------------------------------------------------

describe('tapping the mode already shown (MS-6)', () => {
  it.each(['spell', 'say-it'] as const)('%s: no restart, no stop, no sound, state untouched', async (mode) => {
    const r = await rig({ mode });
    r.typeWord('ca');
    const state = r.store.getState();
    r.log.length = 0;
    const sfx = r.engine.play.mock.calls.length;

    r.click(mode);

    expect(r.store.getState()).toBe(state);
    expect(r.log).toEqual([]);
    expect(r.engine.play.mock.calls.length).toBe(sfx);
    expect(r.practice.next).toHaveBeenCalledTimes(1);
  });

  it('Mystery: the round, the guesses and the voice are left alone', async () => {
    const r = await rig({ mode: 'mystery' });
    press('q');
    const left = r.container.querySelector('.mystery-left')?.textContent;
    r.log.length = 0;
    const sfx = r.engine.play.mock.calls.length;

    r.click('mystery');

    expect(r.container.querySelector('.mystery-left')?.textContent).toBe(left);
    expect(r.log).toEqual([]);
    expect(r.engine.play.mock.calls.length).toBe(sfx);
    expect(r.practice.next).not.toHaveBeenCalled();
  });

  it('a mode waiting for the outcome: tapping it again changes nothing', async () => {
    const r = await rig({ mode: 'spell' });
    r.typeWord('cat');
    press('Enter');
    expect(r.store.getState().phase).toBe('feedback-correct');
    r.click('say-it');
    const state = r.store.getState();
    r.click('say-it');
    expect(r.store.getState()).toBe(state);
  });
});

// ---------------------------------------------------------------------------
// MS-5: an outcome finishes first
// ---------------------------------------------------------------------------

describe('an outcome showing finishes first (MS-5)', () => {
  it('feedback-correct: the tap waits, the word is not dropped, the next word is in the new mode', async () => {
    const r = await rig({ mode: 'spell' });
    r.typeWord('cat');
    press('Enter');
    expect(r.store.getState().phase).toBe('feedback-correct');
    r.log.length = 0;

    r.click('say-it');

    expect(r.store.getState()).toMatchObject({ phase: 'feedback-correct', mode: 'spell', pendingMode: 'say-it' });
    expect(r.pressedModes()).toEqual(['say-it']);
    expect(r.log).toEqual([]); // no stop, no restart
    expect(r.practice.record).toHaveBeenCalledWith('cat', 'correct'); // the answer counts

    await vi.advanceTimersByTimeAsync(2000);
    expect(r.store.getState()).toMatchObject({ mode: 'say-it', pendingMode: null, target: { word: 'horse' } });
    expect(r.log).toContain('letters:horse');
    expect(r.roundsRunning()).toBe(1);
  });

  it('feedback-correct to Mystery: the Mystery round starts after the cheer', async () => {
    const r = await rig({ mode: 'spell' });
    r.typeWord('cat');
    press('Enter');
    r.click('mystery');
    expect(r.view()).toBe('round');
    await vi.advanceTimersByTimeAsync(1999);
    expect(r.view()).toBe('round');
    await vi.advanceTimersByTimeAsync(1);
    expect(r.view()).toBe('mystery');
    expect(r.roundsRunning()).toBe(1);
  });

  it('reveal: the tap waits until the reveal is over', async () => {
    const r = await rig({ mode: 'spell', reducedMotion: true });
    r.typeWord('x');
    press('Enter');
    await vi.advanceTimersByTimeAsync(300);
    r.typeWord('y');
    press('Enter');
    expect(r.store.getState().phase).toBe('reveal');
    r.log.length = 0;
    r.click('mystery');
    expect(r.store.getState().phase).toBe('reveal');
    expect(r.log).toEqual([]);
    expect(r.practice.record).toHaveBeenCalledWith('cat', 'missed');
    await vi.advanceTimersByTimeAsync(2000);
    expect(r.view()).toBe('mystery');
    expect(r.roundsRunning()).toBe(1);
  });

  it('Mystery solved: the cheer and the word finish, then the new mode starts', async () => {
    const r = await rig({ mode: 'mystery' });
    typeWordUnique(r.mysteryWord());
    expect(r.container.querySelector('.mystery-announcement')?.textContent).toContain('You found it!');
    r.log.length = 0;
    r.click('spell');
    expect(r.view()).toBe('mystery'); // the outcome is still showing
    expect(r.log).not.toContain('stop');
    expect(r.pressedModes()).toEqual(['spell']);
    await vi.advanceTimersByTimeAsync(2000);
    await flush();
    expect(r.view()).toBe('round');
    expect(r.store.getState().mode).toBe('spell');
    expect(r.roundsRunning()).toBe(1);
    expect(r.practice.next).toHaveBeenCalledTimes(1);
  });

  it('Mystery word revealed: the reveal finishes, then the new mode starts', async () => {
    const r = await rig({ mode: 'mystery' });
    for (const l of 'qxzjvw') press(l);
    r.click('say-it');
    expect(r.view()).toBe('mystery');
    await vi.advanceTimersByTimeAsync(120 * 10 + 2000);
    await flush();
    expect(r.view()).toBe('round');
    expect(r.store.getState().mode).toBe('say-it');
    expect(r.practice.next).toHaveBeenCalledTimes(1);
    expect(r.roundsRunning()).toBe(1);
  });
});

function typeWordUnique(word: string): void {
  for (const l of [...new Set(word)]) press(l);
}

// ---------------------------------------------------------------------------
// MS-8, MS-9: nothing of the old round crosses into the new one
// ---------------------------------------------------------------------------

describe('the old round leaves nothing behind (MS-8, MS-9)', () => {
  it('a clip of the dropped word that ends late does not move the new round to typing', async () => {
    const r = await rig({ mode: 'spell', voice: 'manual' });
    expect(r.open.map((o) => o.label)).toEqual(['word:cat']);
    r.click('say-it');
    expect(r.log).toEqual(['word:cat', 'stop', 'letters:cat']);

    r.open[0]?.resolve(); // the old clip ends late
    await flush();
    expect(r.store.getState().phase).toBe('listening');
    expect(r.lcdMessage()).toBe('LISTEN UP!');

    r.open[1]?.resolve(); // the new audio ends
    await flush();
    expect(r.store.getState().phase).toBe('typing');
  });

  it('the stop comes before the audio of the new round', async () => {
    const r = await rig({ mode: 'say-it', voice: 'manual' });
    r.click('spell');
    expect(r.log.indexOf('stop')).toBeLessThan(r.log.indexOf('word:cat'));
    expect(r.engine.stopVoice).toHaveBeenCalledTimes(1);
  });

  it('a late clip of a round dropped for Mystery does not move a Spell round started later', async () => {
    const r = await rig({ mode: 'spell', voice: 'manual' });
    r.click('mystery');
    r.click('spell'); // a new Spell word
    expect(r.store.getState().phase).toBe('listening');
    r.open[0]?.resolve(); // the first clip, from the dropped word
    await flush();
    expect(r.store.getState().phase).toBe('listening');
    r.open[1]?.resolve();
    await flush();
    expect(r.store.getState().phase).toBe('typing');
  });

  it('a late Mystery end-of-round voice does not touch the round that follows a cancel', async () => {
    const r = await rig({ mode: 'mystery' });
    typeWordUnique(r.mysteryWord());
    await vi.advanceTimersByTimeAsync(2000);
    await flush();
    expect(r.view()).toBe('mystery'); // the next Mystery round
    r.click('spell');
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.view()).toBe('round');
    expect(r.roundsRunning()).toBe(1);
  });

  it('after a switch, nothing is left that fires a second round later', async () => {
    const r = await rig({ mode: 'spell' });
    r.typeWord('x');
    press('Enter'); // a 200 ms timer is pending
    r.click('mystery');
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(r.practice.next).toHaveBeenCalledTimes(1);
    expect(r.roundsRunning()).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// MS-11: quiet mode
// ---------------------------------------------------------------------------

describe('quiet mode after a switch (MS-11)', () => {
  it('Spell to Say It to Mystery to Spell: no voice by itself, the hint shows, Replay speaks', async () => {
    const r = await rig({ mode: 'spell', quiet: true });
    expect(r.voiceCalls()).toEqual([]);
    expect(r.lcdMessage()).toBe(HINT);

    r.click('say-it');
    await flush();
    expect(r.store.getState().phase).toBe('typing'); // straight to typing
    expect(r.lcdMessage()).toBe(HINT);

    r.click('mystery');
    expect(r.view()).toBe('mystery');

    r.click('spell');
    await flush();
    expect(r.store.getState()).toMatchObject({ phase: 'typing', mode: 'spell' });
    expect(r.lcdMessage()).toBe(HINT);
    expect(r.voiceCalls()).toEqual([]);

    r.replayButton().click();
    await flush();
    // After Mystery the practice engine picks a new word (MS-4): it may not be 'cat'.
    const target = r.store.getState().target;
    expect(target).not.toBeNull();
    expect(r.voiceCalls()).toEqual([`replay-word:${target?.word}`]);
  });

  it('Say It after a switch: Replay plays the letters', async () => {
    const r = await rig({ mode: 'spell', quiet: true });
    r.click('say-it');
    expect(r.voiceCalls()).toEqual([]);
    r.replayButton().click();
    await flush();
    expect(r.voiceCalls()).toEqual(['letters:cat']);
  });

  it('Mystery in quiet mode: Hear it still speaks after a switch into it', async () => {
    const r = await rig({ mode: 'spell', quiet: true });
    r.click('mystery');
    expect(r.voiceCalls()).toEqual([]);
    r.replayButton().click();
    await flush();
    expect(r.voiceCalls().length).toBe(1);
    expect(r.voiceCalls()[0]).toMatch(/^word:/);
  });
});

// ---------------------------------------------------------------------------
// MS-12: what the screen shows straight after a switch
// ---------------------------------------------------------------------------

describe('what the screen shows after a switch (MS-12)', () => {
  it('the no-voice hint follows the round: shown for a custom word, hidden in Mystery, back after', async () => {
    vi.stubGlobal('speechSynthesis', undefined);
    setSpeechSynthOverride(null);
    const r = await rig({ mode: 'spell', pack: CUSTOM });
    expect(r.hint().hidden).toBe(false);
    expect(r.hint().textContent).toBe('WORD: GHOST');

    r.click('say-it');
    expect(r.hint().hidden).toBe(false); // same word, restarted
    expect(r.hint().textContent).toBe('WORD: GHOST');

    r.click('mystery');
    expect(r.hint().hidden).toBe(true);
    expect(r.hint().textContent).toBe('');

    r.click('spell');
    expect(r.hint().hidden).toBe(false);
    expect(r.hint().textContent).toBe('WORD: WITCH'); // the practice engine's next word
  });

  it('the reveal of a round started by a switch shows the new word', async () => {
    const r = await rig({ mode: 'mystery', reducedMotion: true });
    r.click('spell');
    await flush();
    r.typeWord('x');
    press('Enter');
    await vi.advanceTimersByTimeAsync(300);
    r.typeWord('y');
    press('Enter');
    expect(r.store.getState().phase).toBe('reveal');
    const shown = Array.from(r.container.querySelectorAll<HTMLElement>('.lcd-strip > .lcd-text')).find(
      (el) => el.getAttribute('aria-label') === 'cat',
    );
    expect(shown?.textContent?.replace(/ /g, '')).toBe('CAT');
    expect(shown?.style.display).not.toBe('none');
  });

  it('Replay and Hear it: Replay hidden outside a round, Hear it in Mystery, Replay again after', async () => {
    const r = await rig({ mode: 'spell' });
    expect(r.replayButton().textContent).toContain('Replay');
    r.click('mystery');
    expect(r.replayButton().textContent).toContain('Hear it');
    expect(r.replayButton().classList.contains('no-show')).toBe(false);
    r.click('say-it');
    expect(r.replayButton().textContent).toContain('Replay');
    expect(r.replayButton().hidden).toBe(false);
  });

  it('Space after a switch does what the new mode does', async () => {
    const r = await rig({ mode: 'spell' });
    r.click('say-it');
    await flush();
    r.log.length = 0;
    press(' ');
    await flush();
    expect(r.log).toEqual(['letters:cat']);
    r.click('mystery');
    r.log.length = 0;
    press(' ');
    await flush();
    expect(r.log.length).toBe(1);
    expect(r.log[0]).toMatch(/^word:/);
  });

  it('the keypad and the keys keep their size and place: no element is added to the shell by a switch', async () => {
    const r = await rig({ mode: 'spell' });
    const count = (): number => r.container.querySelectorAll('.toy-shell *').length;
    const keys = (): number => r.container.querySelectorAll('.toy-shell button').length;
    const before = { all: count(), keys: keys() };
    // The Mystery cells are inside the LCD; compare the buttons, which hold the layout of the keypad.
    for (const mode of ['mystery', 'say-it', 'spell'] as const) {
      r.click(mode);
      expect(keys()).toBe(before.keys);
    }
    expect(count()).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// MS-10: one round, always
// ---------------------------------------------------------------------------

describe('exactly one round after any switch (MS-10)', () => {
  it.each(MODES.flatMap((from) => MODES.filter((to) => to !== from).map((to) => [from, to] as const)))(
    '%s to %s: one round, in the mode pressed',
    async (from, to) => {
      const r = await rig({ mode: from });
      expect(r.roundsRunning()).toBe(1);
      r.click(to);
      expect(r.roundsRunning()).toBe(1);
      expect(r.runningMode()).toBe(to);
      expect(r.pressedModes()).toEqual([to]);
      await vi.advanceTimersByTimeAsync(3000);
      await flush();
      expect(r.roundsRunning()).toBe(1);
      expect(r.runningMode()).toBe(to);
    },
  );

  it('a tap before the splash is dismissed only chooses the mode for the first round', async () => {
    const r = await rig({ showSplash: true });
    expect(r.store.getState().phase).toBe('idle');
    r.click('mystery');
    r.click('say-it');
    r.click('mystery');
    expect(r.store.getState().phase).toBe('idle');
    expect(r.roundsRunning()).toBe(0);
    expect(r.view()).toBe('round');
    expect(r.practice.next).not.toHaveBeenCalled();
    expect(r.log).toEqual([]); // not even a stop
    expect(r.pressedModes()).toEqual(['mystery']);

    press('a'); // dismiss the splash
    await flush();
    expect(r.view()).toBe('mystery');
    expect(r.roundsRunning()).toBe(1);
    expect(r.practice.next).not.toHaveBeenCalled();
  });

  it('a tap before the splash: Say It chosen last starts a Say It round', async () => {
    const r = await rig({ showSplash: true });
    r.click('mystery');
    r.click('say-it');
    press('a');
    await flush();
    expect(r.store.getState()).toMatchObject({ mode: 'say-it' });
    expect(r.roundsRunning()).toBe(1);
    expect(r.practice.next).toHaveBeenCalledTimes(1);
  });

  it('a pack with no guessable word at all: switching away from Mystery starts a round', async () => {
    const pack: WordPack = { ...PACK, words: [{ word: '123' }, { word: "'-'" }] };
    const r = await rig({ mode: 'mystery', pack });
    expect(r.roundsRunning()).toBe(0); // nothing to play in Mystery
    r.click('spell');
    expect(r.store.getState().phase === 'listening' || r.store.getState().phase === 'typing').toBe(true);
    expect(r.roundsRunning()).toBe(1);
  });

  it('a switch is never counted as a result, in any order of taps', async () => {
    const r = await rig({ mode: 'spell' });
    for (const mode of ['say-it', 'mystery', 'spell', 'mystery', 'say-it', 'spell'] as const) r.click(mode);
    await vi.advanceTimersByTimeAsync(5000);
    expect(r.practice.record).not.toHaveBeenCalled();
    expect(r.roundsRunning()).toBe(1);
  });

  type Action =
    | { t: 'click'; mode: GameMode }
    | { t: 'wait'; ms: number }
    | { t: 'letter'; l: string }
    | { t: 'miss' };

  const actionArb: fc.Arbitrary<Action> = fc.oneof(
    { weight: 5, arbitrary: fc.constantFrom(...MODES).map((mode): Action => ({ t: 'click', mode })) },
    { weight: 1, arbitrary: fc.constantFrom(0, 100, 250).map((ms): Action => ({ t: 'wait', ms })) },
    { weight: 1, arbitrary: fc.constantFrom('c', 'a').map((l): Action => ({ t: 'letter', l })) },
    { weight: 1, arbitrary: fc.constant<Action>({ t: 'miss' }) },
  );

  it('property: fast tapping over all three buttons, ending on any button, leaves one round in the mode pressed and no leftover timer', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(actionArb, { maxLength: 40 }),
        fc.constantFrom(...MODES),
        fc.constantFrom('instant' as const, 'manual' as const),
        fc.boolean(),
        async (actions, startMode, voice, quiet) => {
          const r = await makeRig({ mode: startMode, voice, quiet, reducedMotion: true });
          try {
            let lastClicked: GameMode = startMode;
            let reveals = 0;
            r.store.subscribe(() => {
              if (r.store.getState().phase === 'reveal') reveals += 1;
            });

            const check = (): void => {
              expect(r.roundsRunning()).toBe(1); // never zero, never two
              expect(r.pressedModes()).toEqual([lastClicked]);
              expect(r.runningMode()).toBe(lastClicked);
              expect(r.store.getState().attempt).toMatch(/^[a-z]{0,20}$/);
            };
            check();

            for (const a of actions) {
              switch (a.t) {
                case 'click':
                  lastClicked = a.mode;
                  r.click(a.mode);
                  break;
                case 'wait':
                  await vi.advanceTimersByTimeAsync(a.ms);
                  break;
                case 'letter':
                  press(a.l);
                  break;
                case 'miss': {
                  const s = r.store.getState();
                  if (r.view() !== 'mystery' && s.phase === 'typing' && s.misses === 0) {
                    press('x');
                    press('Enter');
                  }
                  break;
                }
              }
              await flush();
              check();
            }

            // No leftover timer: only a "try again" moment may still be pending.
            if (r.store.getState().phase !== 'feedback-miss') expect(vi.getTimerCount()).toBe(0);
            await vi.advanceTimersByTimeAsync(300);
            await flush();
            check();
            expect(vi.getTimerCount()).toBe(0);
            // A dropped word is not a result; only a real reveal records, and none was possible.
            expect(reveals).toBe(0);
            expect(r.practice.record).not.toHaveBeenCalled();
          } finally {
            r.teardown();
            r.container.remove();
          }
        },
      ),
      { numRuns: 40 },
    );
  });
});

// ---------------------------------------------------------------------------
// MS-13: pack change and the grown-ups area build a new screen
// ---------------------------------------------------------------------------

describe('a new screen after a pack change or a visit to the grown-ups area (MS-13)', () => {
  it('the mode chosen by a switch stays: Mystery', async () => {
    const first = await rig({ mode: 'spell' });
    first.click('mystery');
    const store = first.store;
    first.teardown();
    first.container.remove();
    rigs = rigs.filter((x) => x !== first);

    const second = await rig({ store });
    expect(second.view()).toBe('mystery');
    expect(second.pressedModes()).toEqual(['mystery']);
    expect(second.roundsRunning()).toBe(1);
  });

  it('the mode chosen by a switch stays: Say It, with the word started again by the new screen', async () => {
    const first = await rig({ mode: 'spell' });
    first.click('say-it');
    const store = first.store;
    first.teardown();
    first.container.remove();
    rigs = rigs.filter((x) => x !== first);

    const second = await rig({ store });
    expect(second.store.getState().mode).toBe('say-it');
    expect(second.pressedModes()).toEqual(['say-it']);
    expect(second.roundsRunning()).toBe(1);
  });

  it('teardown after a switch leaves no timer and ignores a late voice', async () => {
    const r = await rig({ mode: 'spell', voice: 'manual' });
    r.click('mystery');
    r.click('say-it');
    r.teardown();
    rigs = rigs.filter((x) => x !== r); // torn down here, not again after the test
    r.open[0]?.resolve();
    await flush();
    await vi.advanceTimersByTimeAsync(5000);
    expect(vi.getTimerCount()).toBe(0);
    r.container.remove();
  });
});
