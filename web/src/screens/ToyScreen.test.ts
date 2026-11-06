// @vitest-environment happy-dom
/**
 * ToyScreen.test.ts — Keyboard handling integration tests for ToyScreen.
 *
 * Tests that the global keydown listener correctly dispatches events to the
 * round store when the user types on a physical keyboard.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mountToyScreen } from './ToyScreen.js';
import { createRoundStore } from '../store/round.js';
import { AudioEngine } from '../audio/engine.js';
import type { FullAudioContextLike } from '../audio/engine.js';
import type { EffectHandlers } from '../store/round.js';
import type { WordPack } from '../../../shared/types/index.js';

// ---------------------------------------------------------------------------
// Fake AudioContext (same pattern as engine.test.ts)
// ---------------------------------------------------------------------------

function makeFakeCtx(): FullAudioContextLike {
  const destination = {} as AudioDestinationNode;

  function makeNodeBase() {
    return { connect() { return {} as AudioNode; }, disconnect() {} };
  }

  const fakeCtx: FullAudioContextLike = {
    currentTime: 0,
    state: 'running' as AudioContextState,
    destination,
    resume: vi.fn().mockResolvedValue(undefined),
    decodeAudioData: vi.fn().mockResolvedValue({ duration: 0 }),
    createOscillator: vi.fn().mockReturnValue({
      ...makeNodeBase(),
      type: 'sine',
      frequency: {
        value: 440,
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
      },
      detune: { value: 0 },
      start: vi.fn(),
      stop: vi.fn(),
    }),
    createGain: vi.fn().mockReturnValue({
      ...makeNodeBase(),
      gain: {
        value: 1,
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
    }),
    createBufferSource: vi.fn().mockReturnValue({
      ...makeNodeBase(),
      buffer: null,
      start: vi.fn(),
    }),
  };
  return fakeCtx;
}

function makeFakeEngine(): AudioEngine {
  return new AudioEngine(() => makeFakeCtx());
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeHandlers(): EffectHandlers {
  return {
    playSfx: vi.fn(),
    speakWord: vi.fn().mockResolvedValue(undefined),
    spellLetters: vi.fn().mockResolvedValue(undefined),
    recordSrs: vi.fn(),
    scheduleTimer: vi.fn().mockReturnValue(() => {}),
  };
}

const testPack: WordPack = {
  id: 'test',
  title: 'Test Pack',
  ageRange: { min: 6, max: 10 },
  words: [
    { word: 'cat' },
    { word: 'dog' },
    { word: 'hat' },
  ],
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ToyScreen keyboard handling', () => {
  let container: HTMLElement;
  let teardown: (() => void) | null = null;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    teardown?.();
    teardown = null;
    container.remove();
  });

  it('mounts without throwing', () => {
    const store = createRoundStore(makeHandlers());
    const engine = makeFakeEngine();
    expect(() => {
      teardown = mountToyScreen(container, store, engine, testPack);
    }).not.toThrow();
  });

  it('shows a splash screen initially', () => {
    const store = createRoundStore(makeHandlers());
    const engine = makeFakeEngine();
    teardown = mountToyScreen(container, store, engine, testPack);

    const splash = container.querySelector('.splash') ?? document.querySelector('.splash');
    expect(splash).not.toBeNull();
  });

  it('removes splash and starts round on any keydown', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const engine = makeFakeEngine();
    teardown = mountToyScreen(container, store, engine, testPack);

    // Simulate pressing any key to dismiss splash
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));

    const splash = document.querySelector('.splash');
    expect(splash).toBeNull();
    // Store should now be in listening or typing phase (not idle)
    expect(store.getState().phase).not.toBe('idle');
  });

  it('dispatches LETTER event for A–Z keys after start', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const engine = makeFakeEngine();
    teardown = mountToyScreen(container, store, engine, testPack);

    // Start the game by pressing a key
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    // Manually simulate AUDIO_DONE to enter typing phase
    store.dispatch({ type: 'AUDIO_DONE' });
    expect(store.getState().phase).toBe('typing');

    // Type a letter
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'c', bubbles: true }));
    expect(store.getState().attempt).toBe('c');
  });

  it('dispatches BACKSPACE event for Backspace key', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const engine = makeFakeEngine();
    teardown = mountToyScreen(container, store, engine, testPack);

    // Start + enter typing
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    store.dispatch({ type: 'AUDIO_DONE' });
    store.dispatch({ type: 'LETTER', letter: 'C' });
    store.dispatch({ type: 'LETTER', letter: 'A' });
    expect(store.getState().attempt).toBe('ca');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true }));
    expect(store.getState().attempt).toBe('c');
  });

  it('dispatches SUBMIT and moves to feedback-correct when spelling is right', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const engine = makeFakeEngine();
    teardown = mountToyScreen(container, store, engine, testPack);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    store.dispatch({ type: 'AUDIO_DONE' });

    // Type the exact target word
    const target = store.getState().target;
    expect(target).not.toBeNull();
    if (target === null) return;

    for (const ch of target.word) {
      store.dispatch({ type: 'LETTER', letter: ch.toUpperCase() });
    }

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(store.getState().phase).toBe('feedback-correct');
  });

  it('typing wrong word then Enter moves to feedback-miss', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const engine = makeFakeEngine();
    teardown = mountToyScreen(container, store, engine, testPack);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    store.dispatch({ type: 'AUDIO_DONE' });

    // Type wrong word (guaranteed wrong for our 3-letter pack words)
    store.dispatch({ type: 'LETTER', letter: 'X' });
    store.dispatch({ type: 'LETTER', letter: 'X' });
    store.dispatch({ type: 'LETTER', letter: 'X' });

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(store.getState().phase).toBe('feedback-miss');
    expect(store.getState().misses).toBe(1);
  });

  it('two wrong submissions trigger reveal phase', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const engine = makeFakeEngine();
    teardown = mountToyScreen(container, store, engine, testPack);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    store.dispatch({ type: 'AUDIO_DONE' });

    // First miss
    store.dispatch({ type: 'LETTER', letter: 'X' });
    store.dispatch({ type: 'SUBMIT' });
    expect(store.getState().phase).toBe('feedback-miss');

    // FEEDBACK_DONE returns to typing
    store.dispatch({ type: 'FEEDBACK_DONE' });
    expect(store.getState().phase).toBe('typing');

    // Second miss
    store.dispatch({ type: 'LETTER', letter: 'X' });
    store.dispatch({ type: 'SUBMIT' });
    expect(store.getState().phase).toBe('reveal');
    expect(store.getState().misses).toBe(2);
  });

  it('teardown removes the keydown listener', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const engine = makeFakeEngine();
    const td = mountToyScreen(container, store, engine, testPack);

    // Start the game
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    store.dispatch({ type: 'AUDIO_DONE' });

    // Tear down
    td();

    const attemptBefore = store.getState().attempt;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }));
    // Attempt should NOT change after teardown
    expect(store.getState().attempt).toBe(attemptBefore);
  });
});
