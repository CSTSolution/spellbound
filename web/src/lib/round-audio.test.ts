/**
 * round-audio.test.ts — quiet-autoplay: Spell and Say It start no voice by
 * themselves in quiet mode, and the round does not wait for one.
 *
 * Fakes only: no real audio, speech or timers.
 */
import { describe, it, expect, vi } from 'vitest';
import * as fc from 'fast-check';
import { createRoundAudio } from './round-audio.js';
import { createRoundStore } from '../store/round.js';
import type { RoundEvent } from '../../../shared/logic/round.js';
import type { WordEntry } from '../../../shared/types/index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

type SpeakOpts = { isCurrent?: () => boolean };

function makeEngine() {
  return {
    speakEntry: vi.fn(
      (_entry: WordEntry, _opts?: SpeakOpts): Promise<'audio' | 'speech' | 'none'> =>
        Promise.resolve('audio'),
    ),
    playLetterSequence: vi.fn((_word: string): Promise<void> => Promise.resolve()),
  };
}

async function flush(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

/** A real round store whose timers fire only when the test says so. */
function makeStore(audio: ReturnType<typeof createRoundAudio>) {
  type Pending = { event: RoundEvent; dispatch: (e: RoundEvent) => void; live: boolean };
  const pending: Pending[] = [];
  const store = createRoundStore({
    playSfx: () => undefined,
    speakWord: audio.speakWord,
    spellLetters: audio.spellLetters,
    recordSrs: () => undefined,
    scheduleTimer: (_ms, event, dispatch) => {
      const item: Pending = { event, dispatch, live: true };
      pending.push(item);
      return () => {
        item.live = false;
      };
    },
  });
  /** Fire every timer that is still live. */
  function tick(): void {
    const batch = pending.splice(0, pending.length);
    for (const item of batch) if (item.live) item.dispatch(item.event);
  }
  return { store, tick };
}

// ---------------------------------------------------------------------------
// Unit tests
// ---------------------------------------------------------------------------

describe('createRoundAudio — quiet mode on', () => {
  it('speakWord resolves and does not touch the engine', async () => {
    const engine = makeEngine();
    const audio = createRoundAudio({ engine, isQuiet: () => true, getTarget: () => ({ word: 'cat' }) });
    await expect(audio.speakWord('cat')).resolves.toBeUndefined();
    expect(engine.speakEntry).not.toHaveBeenCalled();
    expect(engine.playLetterSequence).not.toHaveBeenCalled();
  });

  it('spellLetters resolves and does not touch the engine', async () => {
    const engine = makeEngine();
    const audio = createRoundAudio({ engine, isQuiet: () => true, getTarget: () => ({ word: 'cat' }) });
    await expect(audio.spellLetters('cat')).resolves.toBeUndefined();
    expect(engine.speakEntry).not.toHaveBeenCalled();
    expect(engine.playLetterSequence).not.toHaveBeenCalled();
  });

  it.each(['spell', 'say-it'] as const)('a %s round reaches typing with no voice call', async (mode) => {
    const engine = makeEngine();
    const audio = createRoundAudio({ engine, isQuiet: () => true, getTarget: () => store.getState().target });
    const { store } = makeStore(audio);
    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode });
    await flush();
    expect(store.getState().phase).toBe('typing');
    expect(engine.speakEntry).not.toHaveBeenCalled();
    expect(engine.playLetterSequence).not.toHaveBeenCalled();
  });
});

describe('createRoundAudio — quiet mode off (nothing changes, QA-7)', () => {
  it('speakWord gives the engine the round target, as main.ts did', async () => {
    const engine = makeEngine();
    const entry: WordEntry = { word: 'cat', audioUrl: '/audio/words/cat.mp3' };
    const audio = createRoundAudio({ engine, isQuiet: () => false, getTarget: () => entry });
    await audio.speakWord('cat');
    expect(engine.speakEntry).toHaveBeenCalledTimes(1);
    expect(engine.speakEntry.mock.calls[0]?.[0]).toBe(entry);
    expect(engine.playLetterSequence).not.toHaveBeenCalled();
  });

  it('speakWord gives a bare entry when the target is another word or none', async () => {
    const engine = makeEngine();
    const audio = createRoundAudio({ engine, isQuiet: () => false, getTarget: () => null });
    await audio.speakWord('dog');
    expect(engine.speakEntry.mock.calls[0]?.[0]).toEqual({ word: 'dog' });
  });

  it('isCurrent is true while the round has the word and false when it moved on', async () => {
    const engine = makeEngine();
    let target: WordEntry | null = { word: 'cat' };
    const audio = createRoundAudio({ engine, isQuiet: () => false, getTarget: () => target });
    await audio.speakWord('cat');
    const isCurrent = engine.speakEntry.mock.calls[0]?.[1]?.isCurrent;
    expect(isCurrent?.()).toBe(true);
    target = { word: 'dog' };
    expect(isCurrent?.()).toBe(false);
    target = null;
    expect(isCurrent?.()).toBe(false);
  });

  it('spellLetters plays the letter sequence of the word', async () => {
    const engine = makeEngine();
    const audio = createRoundAudio({ engine, isQuiet: () => false, getTarget: () => null });
    await audio.spellLetters('cat');
    expect(engine.playLetterSequence).toHaveBeenCalledWith('cat');
    expect(engine.speakEntry).not.toHaveBeenCalled();
  });

  it('the round waits in listening until the voice is done', async () => {
    const engine = makeEngine();
    let finish: () => void = () => undefined;
    engine.speakEntry.mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve('audio');
      }),
    );
    const audio = createRoundAudio({ engine, isQuiet: () => false, getTarget: () => store.getState().target });
    const { store } = makeStore(audio);
    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    await flush();
    expect(store.getState().phase).toBe('listening');
    finish();
    await flush();
    expect(store.getState().phase).toBe('typing');
  });
});

describe('createRoundAudio — quiet mode is read when the effect runs', () => {
  it('a switch between two rounds applies to the second round', async () => {
    const engine = makeEngine();
    let quiet = false;
    const audio = createRoundAudio({ engine, isQuiet: () => quiet, getTarget: () => store.getState().target });
    const { store } = makeStore(audio);

    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    await flush();
    expect(engine.speakEntry).toHaveBeenCalledTimes(1);

    quiet = true;
    store.dispatch({ type: 'START', entry: { word: 'dog' }, mode: 'spell' });
    await flush();
    expect(engine.speakEntry).toHaveBeenCalledTimes(1);
    expect(store.getState().phase).toBe('typing');

    quiet = false;
    store.dispatch({ type: 'START', entry: { word: 'hat' }, mode: 'spell' });
    await flush();
    expect(engine.speakEntry).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// Property QA-P1
// ---------------------------------------------------------------------------

type Action =
  | { t: 'start'; mode: 'spell' | 'say-it'; word: string }
  | { t: 'letter'; l: string }
  | { t: 'backspace' }
  | { t: 'submit' }
  | { t: 'audio-done' }
  | { t: 'tick' };

const wordArb = fc.stringMatching(/^[a-z]{1,8}$/);
const letterArb = fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'.split(''));

const actionArb: fc.Arbitrary<Action> = fc.oneof(
  fc.record({ t: fc.constant('start' as const), mode: fc.constantFrom('spell' as const, 'say-it' as const), word: wordArb }),
  fc.record({ t: fc.constant('letter' as const), l: letterArb }),
  fc.constant<Action>({ t: 'backspace' }),
  fc.constant<Action>({ t: 'submit' }),
  fc.constant<Action>({ t: 'audio-done' }),
  fc.constant<Action>({ t: 'tick' }),
);

describe('QA-P1 — quiet mode: no voice by itself, and the round always reaches typing and can finish', () => {
  it('holds for any sequence of round events', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(actionArb, { maxLength: 40 }),
        wordArb,
        fc.constantFrom('spell' as const, 'say-it' as const),
        async (actions, finalWord, finalMode) => {
          const engine = makeEngine();
          const audio = createRoundAudio({
            engine,
            isQuiet: () => true,
            getTarget: () => store.getState().target,
          });
          const { store, tick } = makeStore(audio);

          for (const a of actions) {
            switch (a.t) {
              case 'start':
                store.dispatch({ type: 'START', entry: { word: a.word }, mode: a.mode });
                await flush();
                // Every start reaches typing without any audio event.
                expect(store.getState().phase).toBe('typing');
                break;
              case 'letter':
                store.dispatch({ type: 'LETTER', letter: a.l });
                break;
              case 'backspace':
                store.dispatch({ type: 'BACKSPACE' });
                break;
              case 'submit':
                store.dispatch({ type: 'SUBMIT' });
                break;
              case 'audio-done':
                store.dispatch({ type: 'AUDIO_DONE' });
                break;
              case 'tick':
                tick();
                break;
            }
            await flush();
          }

          // The round can finish: start, type the word, submit, wait out the feedback.
          store.dispatch({ type: 'START', entry: { word: finalWord }, mode: finalMode });
          await flush();
          expect(store.getState().phase).toBe('typing');
          for (const ch of finalWord) store.dispatch({ type: 'LETTER', letter: ch });
          store.dispatch({ type: 'SUBMIT' });
          expect(store.getState().phase).toBe('feedback-correct');
          tick();
          expect(store.getState().phase).toBe('idle');

          // No voice by itself, anywhere.
          expect(engine.speakEntry).not.toHaveBeenCalled();
          expect(engine.playLetterSequence).not.toHaveBeenCalled();
        },
      ),
      { numRuns: 100 },
    );
  });
});
