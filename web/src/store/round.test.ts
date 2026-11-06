/**
 * round.test.ts — Tests for the round store (web/src/store/round.ts).
 *
 * Verifies that the store:
 * 1. Updates state and notifies subscribers.
 * 2. Runs effects through injected fake handlers.
 * 3. Dispatches AUDIO_DONE after speakWord / spellLetters resolves.
 * 4. Dispatches timer events after the scheduled delay.
 * 5. Cancels pending timers on START.
 */

import { describe, expect, it, vi } from 'vitest';
import { createRoundStore } from './round.js';
import type { EffectHandlers } from './round.js';
import type { RoundEvent } from '../../../shared/logic/round.js';
import type { WordEntry } from '../../../shared/types/index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const catEntry: WordEntry = { word: 'cat', audioUrl: '/audio/words/cat.mp3' };

/**
 * Flush all pending microtasks AND one macrotask tick so that both the
 * resolved/rejected branch of a promise and the dispatch it triggers are
 * fully settled before we assert.
 */
async function flushPromises(): Promise<void> {
  await new Promise<void>((r) => setTimeout(r, 0));
}

/** Build a set of spy-based fake handlers. */
function makeFakeHandlers(overrides: Partial<EffectHandlers> = {}): {
  handlers: EffectHandlers;
  spies: {
    playSfx: ReturnType<typeof vi.fn>;
    speakWord: ReturnType<typeof vi.fn>;
    spellLetters: ReturnType<typeof vi.fn>;
    recordSrs: ReturnType<typeof vi.fn>;
    scheduleTimer: ReturnType<typeof vi.fn>;
  };
} {
  const spies = {
    playSfx: vi.fn(),
    speakWord: vi.fn().mockResolvedValue(undefined),
    spellLetters: vi.fn().mockResolvedValue(undefined),
    recordSrs: vi.fn(),
    scheduleTimer: vi.fn().mockReturnValue(() => undefined), // returns a no-op cancel fn
  };

  const handlers: EffectHandlers = {
    playSfx: spies.playSfx,
    speakWord: spies.speakWord,
    spellLetters: spies.spellLetters,
    recordSrs: spies.recordSrs,
    scheduleTimer: spies.scheduleTimer,
    ...overrides,
  };

  return { handlers, spies };
}

// ---------------------------------------------------------------------------
// State and subscriber tests
// ---------------------------------------------------------------------------

describe('createRoundStore — state management', () => {
  it('starts in idle phase', () => {
    const { handlers } = makeFakeHandlers();
    const store = createRoundStore(handlers);
    expect(store.getState().phase).toBe('idle');
  });

  it('updates state after dispatch', () => {
    const { handlers } = makeFakeHandlers();
    const store = createRoundStore(handlers);
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    expect(store.getState().phase).toBe('listening');
  });

  it('notifies subscribers on state change', () => {
    const { handlers } = makeFakeHandlers();
    const store = createRoundStore(handlers);
    const listener = vi.fn();
    store.subscribe(listener);
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('does not notify subscribers when state is unchanged', () => {
    const { handlers } = makeFakeHandlers();
    const store = createRoundStore(handlers);
    const listener = vi.fn();
    store.subscribe(listener);
    // AUDIO_DONE in idle phase — reducer returns same object, no change.
    store.dispatch({ type: 'AUDIO_DONE' });
    expect(listener).not.toHaveBeenCalled();
  });

  it('unsubscribe stops notifications', () => {
    const { handlers } = makeFakeHandlers();
    const store = createRoundStore(handlers);
    const listener = vi.fn();
    const unsub = store.subscribe(listener);
    unsub();
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    expect(listener).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Effect handler tests
// ---------------------------------------------------------------------------

describe('createRoundStore — effects run through injected handlers', () => {
  it('calls speakWord when START in spell mode', () => {
    const { handlers, spies } = makeFakeHandlers();
    const store = createRoundStore(handlers);
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    expect(spies.speakWord).toHaveBeenCalledWith('cat');
    expect(spies.spellLetters).not.toHaveBeenCalled();
  });

  it('calls spellLetters when START in say-it mode', () => {
    const { handlers, spies } = makeFakeHandlers();
    const store = createRoundStore(handlers);
    store.dispatch({ type: 'START', entry: catEntry, mode: 'say-it' });
    expect(spies.spellLetters).toHaveBeenCalledWith('cat');
    expect(spies.speakWord).not.toHaveBeenCalled();
  });

  it('dispatches AUDIO_DONE after speakWord resolves', async () => {
    const { handlers } = makeFakeHandlers();
    const store = createRoundStore(handlers);
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    // speakWord returns a resolved promise; flush microtasks.
    await flushPromises();
    expect(store.getState().phase).toBe('typing');
  });

  it('dispatches AUDIO_DONE even if speakWord rejects', async () => {
    const { handlers } = makeFakeHandlers({
      speakWord: vi.fn().mockRejectedValue(new Error('audio fail')),
    });
    const store = createRoundStore(handlers);
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    await flushPromises();
    expect(store.getState().phase).toBe('typing');
  });

  it('dispatches AUDIO_DONE exactly once when speakWord resolves', async () => {
    const { handlers } = makeFakeHandlers();
    const store = createRoundStore(handlers);
    const dispatched: string[] = [];
    store.subscribe(() => dispatched.push(store.getState().phase));
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    await flushPromises();
    // One state change for START (idle→listening), one for AUDIO_DONE (listening→typing).
    const typingTransitions = dispatched.filter((p) => p === 'typing');
    expect(typingTransitions).toHaveLength(1);
  });

  it('dispatches AUDIO_DONE exactly once when speakWord rejects', async () => {
    const { handlers } = makeFakeHandlers({
      speakWord: vi.fn().mockRejectedValue(new Error('audio fail')),
    });
    const store = createRoundStore(handlers);
    const dispatched: string[] = [];
    store.subscribe(() => dispatched.push(store.getState().phase));
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    await flushPromises();
    const typingTransitions = dispatched.filter((p) => p === 'typing');
    expect(typingTransitions).toHaveLength(1);
  });

  it('calls playSfx key-click on LETTER', () => {
    const { handlers, spies } = makeFakeHandlers();
    const store = createRoundStore(handlers);
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    store.dispatch({ type: 'AUDIO_DONE' });
    store.dispatch({ type: 'LETTER', letter: 'c' });
    expect(spies.playSfx).toHaveBeenCalledWith('key-click');
  });

  it('calls playSfx correct and recordSrs on correct SUBMIT', async () => {
    const { handlers, spies } = makeFakeHandlers();
    const store = createRoundStore(handlers);
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    await flushPromises(); // flush speakWord → AUDIO_DONE
    store.dispatch({ type: 'LETTER', letter: 'c' });
    store.dispatch({ type: 'LETTER', letter: 'a' });
    store.dispatch({ type: 'LETTER', letter: 't' });
    store.dispatch({ type: 'SUBMIT' });
    expect(spies.playSfx).toHaveBeenCalledWith('correct');
    expect(spies.recordSrs).toHaveBeenCalledWith('cat', 'correct');
  });

  it('calls scheduleTimer with 2000 ms on correct SUBMIT', async () => {
    const { handlers, spies } = makeFakeHandlers();
    const store = createRoundStore(handlers);
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    await flushPromises();
    'cat'.split('').forEach((l) => store.dispatch({ type: 'LETTER', letter: l }));
    store.dispatch({ type: 'SUBMIT' });
    expect(spies.scheduleTimer).toHaveBeenCalledWith(
      2000,
      { type: 'FEEDBACK_DONE' },
      expect.any(Function),
    );
  });

  it('cancels pending timers when START is dispatched', async () => {
    const cancelSpy = vi.fn();
    const { handlers } = makeFakeHandlers({
      scheduleTimer: vi.fn().mockReturnValue(cancelSpy),
    });
    const store = createRoundStore(handlers);
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    await flushPromises();
    'cat'.split('').forEach((l) => store.dispatch({ type: 'LETTER', letter: l }));
    store.dispatch({ type: 'SUBMIT' }); // schedules a timer
    // Start a new round — should cancel the previous timer.
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    expect(cancelSpy).toHaveBeenCalled();
  });

  it('calls playSfx miss and scheduleTimer 200 ms on first miss', async () => {
    const { handlers, spies } = makeFakeHandlers();
    const store = createRoundStore(handlers);
    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    await flushPromises();
    store.dispatch({ type: 'LETTER', letter: 'x' });
    store.dispatch({ type: 'SUBMIT' });
    expect(spies.playSfx).toHaveBeenCalledWith('miss');
    expect(spies.scheduleTimer).toHaveBeenCalledWith(
      200,
      { type: 'FEEDBACK_DONE' },
      expect.any(Function),
    );
  });

  it('calls playSfx reveal and recordSrs missed on second miss', async () => {
    const { handlers, spies } = makeFakeHandlers();
    const store = createRoundStore(handlers);

    store.dispatch({ type: 'START', entry: catEntry, mode: 'spell' });
    await flushPromises();

    // First miss
    store.dispatch({ type: 'LETTER', letter: 'x' });
    store.dispatch({ type: 'SUBMIT' });
    store.dispatch({ type: 'FEEDBACK_DONE' });

    // Second miss
    store.dispatch({ type: 'LETTER', letter: 'y' });
    store.dispatch({ type: 'SUBMIT' });

    expect(spies.playSfx).toHaveBeenCalledWith('reveal');
    expect(spies.recordSrs).toHaveBeenCalledWith('cat', 'missed');
  });
});
