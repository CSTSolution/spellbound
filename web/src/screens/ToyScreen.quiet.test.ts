// @vitest-environment happy-dom
/**
 * ToyScreen.quiet.test.ts — quiet-autoplay: in quiet mode Spell and Say It
 * start no voice by themselves, the round does not wait, the LCD says how to
 * hear the word, and Replay / Space still speak. Not in quiet mode nothing
 * changes. Changing quiet mode in the middle of a round does not break it.
 *
 * Fakes: engine (call counters), speech synth (spy), practice, fake timers.
 * The store is wired with `createRoundAudio`, as main.ts does.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fc from 'fast-check';
import { createRoundStore } from '../store/round.js';
import { createSettingsStore } from '../store/settings.js';
import { createRoundAudio } from '../lib/round-audio.js';
import { mountToyScreen } from './ToyScreen.js';
import { setSpeechSynthOverride } from '../audio/speech-fallback.js';
import type { AudioEngine } from '../audio/engine.js';
import type { PracticeEngine } from '../store/practice.js';
import type { WordPack } from '../../../shared/types/index.js';

// ---------------------------------------------------------------------------
// Rig
// ---------------------------------------------------------------------------

const PACK: WordPack = {
  id: 'test',
  title: 'Test pack',
  ageRange: { min: 6, max: 10 },
  words: [
    { word: 'cat', audioUrl: '/audio/words/cat.mp3' },
    { word: 'dog', audioUrl: '/audio/words/dog.mp3' },
    { word: 'hat', audioUrl: '/audio/words/hat.mp3' },
  ],
};

const HINT = 'TAP REPLAY TO HEAR!';

function makePractice(): PracticeEngine {
  return {
    loadPack: () => Promise.resolve(),
    next: (words, last) => words.find((w) => w !== last) ?? words[0] ?? null,
    record: () => undefined,
    deletePack: () => undefined,
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
}

type Rig = ReturnType<typeof makeRig>;

function makeRig(opts: {
  quiet?: boolean;
  mode?: 'spell' | 'say-it';
  reducedMotion?: boolean;
  /** When true the voice effects never finish (a long word), so the round stays in `listening`. */
  voiceHangs?: boolean;
} = {}) {
  const speak = vi.fn();
  setSpeechSynthOverride({ speak, cancel: () => undefined });

  const voiceDone = (): Promise<'audio'> => (opts.voiceHangs === true ? new Promise(() => undefined) : Promise.resolve('audio'));
  const engine = {
    play: vi.fn(),
    playWord: vi.fn((_word: string) => Promise.resolve(true)),
    playLetter: vi.fn((_letter: string) => Promise.resolve(true)),
    playLetterSequence: vi.fn((_word: string) =>
      opts.voiceHangs === true ? new Promise<void>(() => undefined) : Promise.resolve(),
    ),
    speakEntry: vi.fn((_entry: unknown, _o?: unknown) => voiceDone()),
    setQuiet: vi.fn(),
    stopVoice: vi.fn(),
    isQuiet: false,
    preload: vi.fn(() => Promise.resolve()),
    onError: undefined,
  };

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
  const store = createRoundStore({
    playSfx: (name) => engine.play(name),
    speakWord: audio.speakWord,
    spellLetters: audio.spellLetters,
    recordSrs: () => undefined,
    scheduleTimer: (ms, event, dispatch) => {
      const id = setTimeout(() => dispatch(event), ms);
      return () => clearTimeout(id);
    },
  });
  if (opts.mode !== undefined) store.dispatch({ type: 'SET_MODE', mode: opts.mode });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const teardown = mountToyScreen(container, store, engine as unknown as AudioEngine, PACK, settings, makePractice(), {
    showSplash: false,
  });

  /** Every call that could make a sound with the voice. */
  const voiceCalls = (): number =>
    engine.speakEntry.mock.calls.length +
    engine.playWord.mock.calls.length +
    engine.playLetter.mock.calls.length +
    engine.playLetterSequence.mock.calls.length +
    speak.mock.calls.length;

  const lcdMessage = (): string => container.querySelector('.lcd-strip > .lcd-text--dim')?.textContent ?? '';
  const replayButton = (): HTMLButtonElement => {
    const el = container.querySelector<HTMLButtonElement>('.replay-btn');
    if (el === null) throw new Error('no replay button');
    return el;
  };
  const pressSpace = (): void => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  };
  const quietButton = (): HTMLButtonElement => {
    const el = container.querySelector<HTMLButtonElement>('[aria-label="Toggle quiet mode"]');
    if (el === null) throw new Error('no quiet button');
    return el;
  };
  const typeWord = (word: string): void => {
    for (const ch of word) store.dispatch({ type: 'LETTER', letter: ch });
  };

  return { engine, speak, settings, store, container, teardown, voiceCalls, lcdMessage, replayButton, pressSpace, quietButton, typeWord };
}

function cleanup(rig: Rig): void {
  rig.teardown();
  rig.container.remove();
}

let rigs: Rig[] = [];
function track(rig: Rig): Rig {
  rigs.push(rig);
  return rig;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const rig of rigs) cleanup(rig);
  rigs = [];
  setSpeechSynthOverride(null);
  vi.useRealTimers();
  document.body.innerHTML = '';
  delete document.documentElement.dataset['reducedMotion'];
  delete document.documentElement.dataset['dyslexiaFont'];
});

// ---------------------------------------------------------------------------
// QA-1, QA-2: a quiet round starts silent and goes straight to typing
// ---------------------------------------------------------------------------

describe('quiet mode — a round starts with no voice and goes straight to typing', () => {
  it.each(['spell', 'say-it'] as const)('%s: typing, no voice call, the LCD says how to hear', async (mode) => {
    const rig = track(makeRig({ quiet: true, mode }));
    await flush();
    expect(rig.store.getState().phase).toBe('typing');
    expect(rig.store.getState().mode).toBe(mode);
    expect(rig.voiceCalls()).toBe(0);
    expect(rig.engine.play).not.toHaveBeenCalled();
    expect(rig.lcdMessage()).toBe(HINT);
  });

  it('the Replay button is visible straight away', async () => {
    const rig = track(makeRig({ quiet: true }));
    await flush();
    expect(rig.replayButton().hidden).toBe(false);
  });

  it('keys can be typed and the round can be answered', async () => {
    const rig = track(makeRig({ quiet: true }));
    await flush();
    rig.typeWord('cat');
    expect(rig.store.getState().attempt).toBe('cat');
    rig.store.dispatch({ type: 'SUBMIT' });
    expect(rig.store.getState().phase).toBe('feedback-correct');
    expect(rig.voiceCalls()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// QA-3: Replay and Space are requests
// ---------------------------------------------------------------------------

describe('quiet mode — Replay and Space speak', () => {
  it('Spell: the Replay button plays the word', async () => {
    const rig = track(makeRig({ quiet: true, mode: 'spell' }));
    await flush();
    rig.replayButton().click();
    await flush();
    expect(rig.engine.playWord).toHaveBeenCalledWith('cat');
  });

  it('Spell: Space plays the word', async () => {
    const rig = track(makeRig({ quiet: true, mode: 'spell' }));
    await flush();
    rig.pressSpace();
    await flush();
    expect(rig.engine.playWord).toHaveBeenCalledWith('cat');
  });

  it('Say It: the Replay button plays the letters', async () => {
    const rig = track(makeRig({ quiet: true, mode: 'say-it' }));
    await flush();
    rig.replayButton().click();
    await flush();
    expect(rig.engine.playLetterSequence).toHaveBeenCalledWith('cat');
  });

  it('Say It: Space plays the letters', async () => {
    const rig = track(makeRig({ quiet: true, mode: 'say-it' }));
    await flush();
    rig.pressSpace();
    await flush();
    expect(rig.engine.playLetterSequence).toHaveBeenCalledWith('cat');
  });

  it('a replay does not change the round', async () => {
    const rig = track(makeRig({ quiet: true }));
    await flush();
    rig.typeWord('ca');
    rig.replayButton().click();
    await flush();
    expect(rig.store.getState().phase).toBe('typing');
    expect(rig.store.getState().attempt).toBe('ca');
  });
});

// ---------------------------------------------------------------------------
// QA-4: the end of a round is silent
// ---------------------------------------------------------------------------

describe('quiet mode — correct, miss and reveal are silent', () => {
  it('correct: no voice, and the next round starts silent too', async () => {
    const rig = track(makeRig({ quiet: true }));
    await flush();
    rig.typeWord('cat');
    rig.store.dispatch({ type: 'SUBMIT' });
    expect(rig.store.getState().phase).toBe('feedback-correct');
    await vi.advanceTimersByTimeAsync(2100);
    await flush();
    expect(rig.store.getState().target?.word).toBe('dog');
    expect(rig.store.getState().phase).toBe('typing');
    expect(rig.voiceCalls()).toBe(0);
  });

  it('miss then reveal: no voice, and the reveal shows the word on the LCD', async () => {
    const rig = track(makeRig({ quiet: true, reducedMotion: true }));
    await flush();
    rig.typeWord('x');
    rig.store.dispatch({ type: 'SUBMIT' });
    expect(rig.store.getState().phase).toBe('feedback-miss');
    await vi.advanceTimersByTimeAsync(250);
    expect(rig.store.getState().phase).toBe('typing');
    rig.typeWord('x');
    rig.store.dispatch({ type: 'SUBMIT' });
    expect(rig.store.getState().phase).toBe('reveal');

    const shown = Array.from(rig.container.querySelectorAll<HTMLElement>('.lcd-strip > .lcd-text')).find(
      (el) => el.getAttribute('aria-label') === 'cat',
    );
    expect(shown?.textContent?.replace(/ /g, '')).toBe('CAT');
    expect(shown?.style.display).not.toBe('none');

    await vi.advanceTimersByTimeAsync(2100);
    await flush();
    expect(rig.store.getState().phase).toBe('typing');
    expect(rig.voiceCalls()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// QA-5: quiet mode changes in the middle of a round
// ---------------------------------------------------------------------------

describe('quiet mode — switched in the middle of a round', () => {
  it('on while listening: the engine is told, the round goes to typing at once, the LCD follows', async () => {
    const rig = track(makeRig({ quiet: false, voiceHangs: true }));
    await flush();
    expect(rig.store.getState().phase).toBe('listening');
    expect(rig.lcdMessage()).toBe('LISTEN...');

    rig.quietButton().click();

    expect(rig.engine.setQuiet).toHaveBeenLastCalledWith(true);
    expect(rig.store.getState().phase).toBe('typing');
    expect(rig.store.getState().target?.word).toBe('cat');
    expect(rig.lcdMessage()).toBe(HINT);
  });

  it('on while listening in Say It: the same', async () => {
    const rig = track(makeRig({ quiet: false, mode: 'say-it', voiceHangs: true }));
    await flush();
    expect(rig.store.getState().phase).toBe('listening');
    rig.quietButton().click();
    expect(rig.store.getState().phase).toBe('typing');
    expect(rig.lcdMessage()).toBe(HINT);
  });

  it('on while typing: the attempt and phase stay, nothing is spoken', async () => {
    const rig = track(makeRig({ quiet: false }));
    await flush();
    expect(rig.store.getState().phase).toBe('typing');
    rig.typeWord('ca');
    const before = rig.voiceCalls();

    rig.quietButton().click();

    expect(rig.store.getState().phase).toBe('typing');
    expect(rig.store.getState().attempt).toBe('ca');
    expect(rig.voiceCalls()).toBe(before);
    expect(rig.lcdMessage()).toBe(HINT);
  });

  it('on during feedback: the phase stays and the round goes on', async () => {
    const rig = track(makeRig({ quiet: false }));
    await flush();
    rig.typeWord('cat');
    rig.store.dispatch({ type: 'SUBMIT' });
    rig.quietButton().click();
    expect(rig.store.getState().phase).toBe('feedback-correct');
    await vi.advanceTimersByTimeAsync(2100);
    await flush();
    expect(rig.store.getState().phase).toBe('typing');
    expect(rig.store.getState().target?.word).toBe('dog');
  });

  it('off while typing: nothing starts, the attempt stays, the next round speaks as usual', async () => {
    const rig = track(makeRig({ quiet: true }));
    await flush();
    rig.typeWord('ca');
    expect(rig.voiceCalls()).toBe(0);

    rig.quietButton().click();

    expect(rig.settings.getState().quietMode).toBe(false);
    expect(rig.engine.setQuiet).toHaveBeenLastCalledWith(false);
    expect(rig.store.getState().phase).toBe('typing');
    expect(rig.store.getState().attempt).toBe('ca');
    expect(rig.voiceCalls()).toBe(0);
    expect(rig.lcdMessage()).toBe('SPELL IT!');

    rig.typeWord('t');
    rig.store.dispatch({ type: 'SUBMIT' });
    await vi.advanceTimersByTimeAsync(2100);
    await flush();
    expect(rig.store.getState().target?.word).toBe('dog');
    expect(rig.engine.speakEntry).toHaveBeenCalledTimes(1);
  });

  it('on, off and on again several times in one round does not break it', async () => {
    const rig = track(makeRig({ quiet: false }));
    await flush();
    for (let i = 0; i < 5; i += 1) rig.quietButton().click();
    expect(rig.settings.getState().quietMode).toBe(true);
    expect(rig.store.getState().phase).toBe('typing');
    rig.typeWord('cat');
    rig.store.dispatch({ type: 'SUBMIT' });
    expect(rig.store.getState().phase).toBe('feedback-correct');
  });
});

// ---------------------------------------------------------------------------
// QA-7: not in quiet mode, nothing changes
// ---------------------------------------------------------------------------

describe('not in quiet mode — nothing changes', () => {
  it('Spell: the word is spoken at the start, from the round target; the round waits for it', async () => {
    const rig = track(makeRig({ quiet: false, mode: 'spell', voiceHangs: true }));
    await flush();
    expect(rig.engine.speakEntry).toHaveBeenCalledTimes(1);
    expect(rig.engine.speakEntry.mock.calls[0]?.[0]).toEqual({ word: 'cat', audioUrl: '/audio/words/cat.mp3' });
    expect(rig.engine.playLetterSequence).not.toHaveBeenCalled();
    expect(rig.store.getState().phase).toBe('listening');
    expect(rig.lcdMessage()).toBe('LISTEN...');
  });

  it('Say It: the letters are spoken at the start', async () => {
    const rig = track(makeRig({ quiet: false, mode: 'say-it', voiceHangs: true }));
    await flush();
    expect(rig.engine.playLetterSequence).toHaveBeenCalledWith('cat');
    expect(rig.engine.speakEntry).not.toHaveBeenCalled();
    expect(rig.store.getState().phase).toBe('listening');
    expect(rig.lcdMessage()).toBe('LISTEN UP!');
  });

  it('when the voice is done the round types, with the old message', async () => {
    const rig = track(makeRig({ quiet: false, mode: 'spell' }));
    await flush();
    expect(rig.store.getState().phase).toBe('typing');
    expect(rig.lcdMessage()).toBe('SPELL IT!');
    expect(rig.speak).not.toHaveBeenCalled();
  });

  it('the quiet button turns the hint on and off', async () => {
    const rig = track(makeRig({ quiet: false }));
    await flush();
    expect(rig.lcdMessage()).toBe('SPELL IT!');
    rig.quietButton().click();
    expect(rig.lcdMessage()).toBe(HINT);
    rig.quietButton().click();
    expect(rig.lcdMessage()).toBe('SPELL IT!');
  });
});

// ---------------------------------------------------------------------------
// Property QA-P2
// ---------------------------------------------------------------------------

type Action =
  | { t: 'letter'; l: string }
  | { t: 'backspace' }
  | { t: 'submit' }
  | { t: 'button' }
  | { t: 'space' }
  | { t: 'wait'; ms: number };

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  fc.record({ t: fc.constant('letter' as const), l: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'.split('')) }),
  fc.constant<Action>({ t: 'backspace' }),
  fc.constant<Action>({ t: 'submit' }),
  fc.constant<Action>({ t: 'button' }),
  fc.constant<Action>({ t: 'space' }),
  fc.record({ t: fc.constant('wait' as const), ms: fc.constantFrom(100, 250, 1000, 2100) }),
);

describe('QA-P2 — quiet mode: no voice unless a replay was asked after the last round start; never stuck', () => {
  it('holds for any sequence of key presses, replays and time', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(actionArb, { maxLength: 40 }),
        fc.constantFrom('spell' as const, 'say-it' as const),
        async (actions, mode) => {
          const rig = makeRig({ quiet: true, mode, reducedMotion: true });
          try {
            // Reset the tally every time a round starts.
            let base = 0;
            let replays = 0;
            let prev = rig.store.getState().phase;
            rig.store.subscribe(() => {
              const phase = rig.store.getState().phase;
              if (phase === 'listening' && prev !== 'listening') {
                base = rig.voiceCalls();
                replays = 0;
              }
              prev = phase;
            });
            await flush();

            const check = (): void => {
              // The round is never left waiting for a voice.
              expect(rig.store.getState().phase).not.toBe('listening');
              // Voice calls since the last start never exceed the replays asked since then.
              expect(rig.voiceCalls() - base).toBeLessThanOrEqual(replays);
            };
            check();

            for (const a of actions) {
              switch (a.t) {
                case 'letter':
                  rig.store.dispatch({ type: 'LETTER', letter: a.l });
                  break;
                case 'backspace':
                  rig.store.dispatch({ type: 'BACKSPACE' });
                  break;
                case 'submit':
                  rig.store.dispatch({ type: 'SUBMIT' });
                  break;
                case 'button':
                  replays += 1;
                  rig.replayButton().click();
                  break;
                case 'space':
                  replays += 1;
                  rig.pressSpace();
                  break;
                case 'wait':
                  await vi.advanceTimersByTimeAsync(a.ms);
                  break;
              }
              await flush();
              check();
            }
          } finally {
            cleanup(rig);
          }
        },
      ),
      { numRuns: 30 },
    );
  });
});
