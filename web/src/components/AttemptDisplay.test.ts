// @vitest-environment happy-dom
/**
 * AttemptDisplay.test.ts — Unit tests for the AttemptDisplay component.
 */
import { describe, it, expect, vi } from 'vitest';
import { createAttemptDisplay } from './AttemptDisplay.js';
import { createRoundStore } from '../store/round.js';
import type { EffectHandlers } from '../store/round.js';
import { createToyShell } from './ToyShell.js';
import { createSettingsStore } from '../store/settings.js';
import type { AudioEngine } from '../audio/engine.js';
import { createMysteryStore } from '../store/mystery.js';
import { createLetterRouter } from '../lib/letter-input.js';

function makeHandlers(): EffectHandlers {
  return {
    playSfx: vi.fn(),
    speakWord: vi.fn().mockResolvedValue(undefined),
    spellLetters: vi.fn().mockResolvedValue(undefined),
    recordSrs: vi.fn(),
    scheduleTimer: vi.fn().mockReturnValue(() => {}),
  };
}

/** Minimal AudioEngine stub — only the methods ToyShell calls. */
function makeEngine(): AudioEngine {
  return {
    play: vi.fn(),
    playWord: vi.fn().mockResolvedValue(undefined),
    playLetter: vi.fn().mockResolvedValue(undefined),
    setQuiet: vi.fn(),
    preload: vi.fn(),
  } as unknown as AudioEngine;
}

describe('createAttemptDisplay', () => {
  it('has role="status"', () => {
    const store = createRoundStore(makeHandlers());
    const el = createAttemptDisplay({ store, getReducedMotion: () => false });
    expect(el.getAttribute('role')).toBe('status');
  });

  it('has aria-live="polite"', () => {
    const store = createRoundStore(makeHandlers());
    const el = createAttemptDisplay({ store, getReducedMotion: () => false });
    expect(el.getAttribute('aria-live')).toBe('polite');
  });

  it('updates text when letters are dispatched', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const el = createAttemptDisplay({ store, getReducedMotion: () => false });

    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    store.dispatch({ type: 'AUDIO_DONE' });
    store.dispatch({ type: 'LETTER', letter: 'C' });
    store.dispatch({ type: 'LETTER', letter: 'A' });

    // Should show "C A" (spaced uppercase)
    expect(el.textContent).toContain('C');
    expect(el.textContent).toContain('A');
  });

  it('shows underscore when attempt is empty in typing phase', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const el = createAttemptDisplay({ store, getReducedMotion: () => false });

    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    store.dispatch({ type: 'AUDIO_DONE' });

    expect(el.textContent).toBe('_');
  });

  it('clears text on backspace', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const el = createAttemptDisplay({ store, getReducedMotion: () => false });

    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    store.dispatch({ type: 'AUDIO_DONE' });
    store.dispatch({ type: 'LETTER', letter: 'C' });
    store.dispatch({ type: 'BACKSPACE' });

    expect(el.textContent).toBe('_');
  });

  it('adds shake class on feedback-miss when reducedMotion is false', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const el = createAttemptDisplay({ store, getReducedMotion: () => false });

    // Attach to a document so offsetWidth forces reflow
    document.body.appendChild(el);

    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    store.dispatch({ type: 'AUDIO_DONE' });
    store.dispatch({ type: 'LETTER', letter: 'D' });
    store.dispatch({ type: 'LETTER', letter: 'O' });
    store.dispatch({ type: 'LETTER', letter: 'G' });
    store.dispatch({ type: 'SUBMIT' }); // wrong → feedback-miss

    expect(store.getState().phase).toBe('feedback-miss');
    expect(el.classList.contains('lcd-attempt--shake')).toBe(true);

    document.body.removeChild(el);
  });

  it('does NOT add shake class when reducedMotion is true', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const el = createAttemptDisplay({ store, getReducedMotion: () => true });

    document.body.appendChild(el);

    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    store.dispatch({ type: 'AUDIO_DONE' });
    store.dispatch({ type: 'LETTER', letter: 'D' });
    store.dispatch({ type: 'SUBMIT' });

    expect(el.classList.contains('lcd-attempt--shake')).toBe(false);

    document.body.removeChild(el);
  });

  it('shows correct word with checkmark on feedback-correct', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const el = createAttemptDisplay({ store, getReducedMotion: () => true });

    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    store.dispatch({ type: 'AUDIO_DONE' });
    store.dispatch({ type: 'LETTER', letter: 'C' });
    store.dispatch({ type: 'LETTER', letter: 'A' });
    store.dispatch({ type: 'LETTER', letter: 'T' });
    store.dispatch({ type: 'SUBMIT' });

    expect(store.getState().phase).toBe('feedback-correct');
    expect(el.textContent).toContain('CAT');
  });
});

// ---------------------------------------------------------------------------
// Regression tests — Bug 2 (contrast): attempt must be inside .lcd-strip
// ---------------------------------------------------------------------------

describe('AttemptDisplay placement regression (Bug 2 — contrast)', () => {
  it('.lcd-attempt is a descendant of .lcd-strip when mounted via ToyShell', () => {
    const store = createRoundStore(makeHandlers());
    const engine = makeEngine();
    const settings = createSettingsStore(null, null);
    const mystery = createMysteryStore({
      playSfx: () => undefined,
      speakLetter: () => Promise.resolve(),
      speakWord: () => Promise.resolve(),
      scheduleTimer: () => () => undefined,
    });
    const router = createLetterRouter({ round: store, mystery, playClick: () => undefined });

    const shellHandle = createToyShell({
      store,
      mystery,
      router,
      engine,
      settings,
      onReplay: vi.fn(),
      getRevealLetters: () => [],
    });

    document.body.appendChild(shellHandle.element);

    // The .lcd-attempt element must be INSIDE .lcd-strip so it gets the
    // black background and therefore AA contrast (design.md rule 1).
    const attemptInsideLcd = shellHandle.element.querySelector('.lcd-strip .lcd-attempt');
    expect(attemptInsideLcd).not.toBeNull();

    // Confirm it is NOT a direct child of .toy-shell (i.e. not on the orange shell)
    const attemptDirectChild = Array.from(
      shellHandle.element.children,
    ).find((c) => c.classList.contains('lcd-attempt'));
    expect(attemptDirectChild).toBeUndefined();

    document.body.removeChild(shellHandle.element);
  });
});
