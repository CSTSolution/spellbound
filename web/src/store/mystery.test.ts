/**
 * mystery.test.ts — Tests for the Mystery store: effects run in order, voice
 * results and timers are guarded, destroy() cleans up (MYST-7.4, MYST-15.1).
 * Fake handlers and a manual timer queue; no real timers, audio or network.
 */

import { describe, expect, it, vi } from 'vitest';
import { createMysteryStore } from './mystery.js';
import type { MysteryHandlers } from './mystery.js';
import type { MysteryEvent } from '../../../shared/logic/mystery.js';
import type { WordEntry } from '../../../shared/types/index.js';

type Timer = { ms: number; event: MysteryEvent; cancelled: boolean; fired: boolean; fire: () => void };

function setup() {
  const log: string[] = [];
  const timers: Timer[] = [];
  const wordCalls: { entry: WordEntry; isCurrent: () => boolean; resolve: () => void; reject: () => void }[] = [];

  const handlers: MysteryHandlers = {
    playSfx: (name) => {
      log.push(`sfx:${name}`);
    },
    speakLetter: (letter) => {
      log.push(`letter:${letter}`);
      return Promise.resolve();
    },
    speakWord: (entry, isCurrent) =>
      new Promise<void>((resolve, reject) => {
        log.push(`word:${entry.word}`);
        wordCalls.push({ entry, isCurrent, resolve, reject: () => reject(new Error('voice failed')) });
      }),
    scheduleTimer: (ms, event, dispatch) => {
      const t: Timer = {
        ms,
        event,
        cancelled: false,
        fired: false,
        fire: () => {
          if (t.cancelled) return;
          t.fired = true;
          dispatch(event);
        },
      };
      timers.push(t);
      log.push(`timer:${ms.toString()}:${event.type}`);
      return () => {
        t.cancelled = true;
      };
    },
  };
  const store = createMysteryStore(handlers);
  return { store, log, timers, wordCalls };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

const cat: WordEntry = { word: 'cat' };

describe('createMysteryStore', () => {
  it('runs the effects of a guess in order', () => {
    const { store, log } = setup();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    store.dispatch({ type: 'GUESS', letter: 'a' });
    store.dispatch({ type: 'GUESS', letter: 'q' });
    expect(log).toEqual(['sfx:found', 'letter:a', 'sfx:spook']);
  });

  it('a solved round says the word, sets a hold timer, and ends when both are done', async () => {
    const { store, log, timers, wordCalls } = setup();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    for (const l of ['c', 'a', 't']) store.dispatch({ type: 'GUESS', letter: l });
    expect(store.getState().phase).toBe('solved');
    expect(log.slice(-3)).toEqual(['sfx:correct', 'word:cat', 'timer:2000:HOLD_DONE']);

    wordCalls[0]?.resolve();
    await flush();
    expect(store.getState().audioDone).toBe(true);
    timers[0]?.fire();
    expect(store.getState().phase).toBe('idle');
  });

  it('a rejected voice still counts as done', async () => {
    const { store, wordCalls } = setup();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    for (const l of ['c', 'a', 't']) store.dispatch({ type: 'GUESS', letter: l });
    wordCalls[0]?.reject();
    await flush();
    expect(store.getState().audioDone).toBe(true);
  });

  it('a throwing voice handler does not escape and counts as done', async () => {
    const { store } = setup();
    const throwing = createMysteryStore({
      playSfx: () => undefined,
      speakLetter: () => {
        throw new Error('boom');
      },
      speakWord: () => {
        throw new Error('boom');
      },
      scheduleTimer: () => () => undefined,
    });
    throwing.dispatch({ type: 'START', entry: cat, stepMs: 0 });
    expect(() => {
      for (const l of ['a', 'c', 't']) throwing.dispatch({ type: 'GUESS', letter: l });
    }).not.toThrow();
    await flush();
    expect(throwing.getState().audioDone).toBe(true);
    expect(store.getState().phase).toBe('idle');
  });

  it('a 6-miss round reveals one cell per timer and says the word after the last one', () => {
    const { store, log, timers } = setup();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    for (const l of ['q', 'x', 'z', 'w', 'v', 'j']) store.dispatch({ type: 'GUESS', letter: l });
    expect(store.getState().phase).toBe('reveal');
    const steps = timers.filter((t) => t.event.type === 'REVEAL_STEP');
    expect(steps).toHaveLength(1);
    expect(steps[0]?.ms).toBe(120);

    for (let i = 0; i < 3; i += 1) {
      const next = timers.filter((t) => t.event.type === 'REVEAL_STEP' && !t.fired && !t.cancelled)[0];
      next?.fire();
    }
    expect(store.getState().shown).toBe(3);
    expect(log.filter((l) => l === 'word:cat')).toHaveLength(1);
    expect(log.at(-1)).toBe('timer:2000:HOLD_DONE');
  });

  it('isCurrent is true during the round and false after it ended', async () => {
    const { store, timers, wordCalls } = setup();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    for (const l of ['c', 'a', 't']) store.dispatch({ type: 'GUESS', letter: l });
    const call = wordCalls[0];
    expect(call?.isCurrent()).toBe(true);
    call?.resolve();
    await flush();
    timers[0]?.fire();
    expect(store.getState().phase).toBe('idle');
    expect(call?.isCurrent()).toBe(false);
  });

  it('isCurrent turns false after destroy()', () => {
    const { store, wordCalls } = setup();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    for (const l of ['c', 'a', 't']) store.dispatch({ type: 'GUESS', letter: l });
    const call = wordCalls[0];
    expect(call?.isCurrent()).toBe(true);
    store.destroy();
    expect(call?.isCurrent()).toBe(false);
  });

  it('a voice result from an old round does not touch the new round', async () => {
    const { store, timers, wordCalls } = setup();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    for (const l of ['c', 'a', 't']) store.dispatch({ type: 'GUESS', letter: l });
    timers[0]?.fire(); // hold done; the voice is still running
    store.dispatch({ type: 'AUDIO_DONE' }); // would end the round... but test the stale path below
    expect(store.getState().phase).toBe('idle');

    // New round, solved; the old voice finishes now.
    store.dispatch({ type: 'START', entry: { word: 'dog' }, stepMs: 120 });
    for (const l of ['d', 'o', 'g']) store.dispatch({ type: 'GUESS', letter: l });
    wordCalls[0]?.resolve(); // the OLD word's voice
    await flush();
    expect(store.getState().phase).toBe('solved');
    expect(store.getState().audioDone).toBe(false);
  });

  it('notifies subscribers only when the state object changed', () => {
    const { store } = setup();
    const listener = vi.fn();
    store.subscribe(listener);
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    expect(listener).toHaveBeenCalledTimes(1);
    store.dispatch({ type: 'GUESS', letter: 'c' });
    expect(listener).toHaveBeenCalledTimes(2);
    store.dispatch({ type: 'GUESS', letter: 'C' }); // repeat
    store.dispatch({ type: 'GUESS', letter: '1' }); // not a letter
    store.dispatch({ type: 'HOLD_DONE' }); // stray
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('subscribe returns an unsubscribe function', () => {
    const { store } = setup();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    off();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('destroy()', () => {
  it('cancels every pending timer and clears listeners', () => {
    const { store, timers } = setup();
    const listener = vi.fn();
    store.subscribe(listener);
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    for (const l of ['q', 'x', 'z', 'w', 'v', 'j']) store.dispatch({ type: 'GUESS', letter: l });
    listener.mockClear();

    store.destroy();
    expect(timers.length).toBeGreaterThan(0);
    expect(timers.every((t) => t.cancelled || t.fired)).toBe(true);

    for (const t of timers) t.fire(); // a late timer does nothing
    expect(listener).not.toHaveBeenCalled();
    expect(store.getState().shown).toBe(0);
  });

  it('makes a late AUDIO_DONE and later events do nothing', async () => {
    const { store, wordCalls, log } = setup();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    for (const l of ['c', 'a', 't']) store.dispatch({ type: 'GUESS', letter: l });
    store.destroy();
    const before = store.getState();
    log.length = 0;

    wordCalls[0]?.resolve();
    await flush();
    store.dispatch({ type: 'AUDIO_DONE' });
    store.dispatch({ type: 'START', entry: { word: 'dog' }, stepMs: 0 });
    expect(store.getState()).toBe(before);
    expect(log).toEqual([]);
  });

  it('does not call a subscriber added after destroy()', () => {
    const { store } = setup();
    store.destroy();
    const listener = vi.fn();
    store.subscribe(listener)();
    store.dispatch({ type: 'START', entry: cat, stepMs: 0 });
    expect(listener).not.toHaveBeenCalled();
  });

  it('is safe to call twice', () => {
    const { store } = setup();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    store.destroy();
    expect(() => store.destroy()).not.toThrow();
  });
});

describe('CANCEL (mode-switch-now)', () => {
  function setupWithStop() {
    const order: string[] = [];
    const timers: Timer[] = [];
    const store = createMysteryStore({
      playSfx: (name) => {
        order.push(`sfx:${name}`);
      },
      speakLetter: (letter) => {
        order.push(`letter:${letter}`);
        return Promise.resolve();
      },
      speakWord: (entry) => {
        order.push(`word:${entry.word}`);
        return Promise.resolve();
      },
      stopVoice: () => {
        order.push('stop-voice');
      },
      scheduleTimer: (ms, event, dispatch) => {
        const t: Timer = {
          ms,
          event,
          cancelled: false,
          fired: false,
          fire: () => {
            if (t.cancelled) return;
            t.fired = true;
            dispatch(event);
          },
        };
        timers.push(t);
        return () => {
          t.cancelled = true;
        };
      },
    });
    return { store, order, timers };
  }

  it('returns a guessing round to idle, stops the voice, and the voice stops before listeners run', () => {
    const { store, order } = setupWithStop();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    store.dispatch({ type: 'GUESS', letter: 'a' });
    store.subscribe(() => order.push(`listener:${store.getState().phase}`));
    order.length = 0;

    store.dispatch({ type: 'CANCEL' });

    expect(store.getState().phase).toBe('idle');
    expect(order).toEqual(['stop-voice', 'listener:idle']);
  });

  it('is not a finished round: no word is said and no timer is started', () => {
    const { store, order, timers } = setupWithStop();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    store.dispatch({ type: 'CANCEL' });
    expect(order.filter((o) => o.startsWith('word:'))).toEqual([]);
    expect(timers).toEqual([]);
  });

  it('a solved round is left to finish: no stop, timers kept', () => {
    const { store, order, timers } = setupWithStop();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    for (const l of ['c', 'a', 't']) store.dispatch({ type: 'GUESS', letter: l });
    expect(store.getState().phase).toBe('solved');
    order.length = 0;
    store.dispatch({ type: 'CANCEL' });
    expect(store.getState().phase).toBe('solved');
    expect(order).toEqual([]);
    expect(timers.some((t) => t.cancelled)).toBe(false);
  });

  it('a late timer and a late voice of a finished round do not touch a round started after a cancel', async () => {
    const { store, timers } = setupWithStop();
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    for (const l of ['c', 'a', 't']) store.dispatch({ type: 'GUESS', letter: l });
    // let the first round end by its own gates
    timers[0]?.fire();
    await flush();
    expect(store.getState().phase).toBe('idle');

    store.dispatch({ type: 'START', entry: { word: 'dog' }, stepMs: 120 });
    store.dispatch({ type: 'CANCEL' });
    store.dispatch({ type: 'START', entry: { word: 'horse' }, stepMs: 120 });
    timers[0]?.fire(); // an old timer fires again: it must do nothing
    store.dispatch({ type: 'AUDIO_DONE' });
    expect(store.getState().phase).toBe('guessing');
    expect(store.getState().target?.word).toBe('horse');
  });

  it('does not stop the voice for an idle store or after destroy()', () => {
    const { store, order } = setupWithStop();
    store.dispatch({ type: 'CANCEL' });
    expect(order).toEqual([]);
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    store.destroy();
    store.dispatch({ type: 'CANCEL' });
    expect(order).toEqual([]);
  });

  it('a throwing stopVoice does not stop the cancel', () => {
    const store = createMysteryStore({
      playSfx: () => undefined,
      speakLetter: () => Promise.resolve(),
      speakWord: () => Promise.resolve(),
      stopVoice: () => {
        throw new Error('no voice');
      },
      scheduleTimer: () => () => undefined,
    });
    store.dispatch({ type: 'START', entry: cat, stepMs: 120 });
    expect(() => store.dispatch({ type: 'CANCEL' })).not.toThrow();
    expect(store.getState().phase).toBe('idle');
  });
});
