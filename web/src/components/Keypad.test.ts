// @vitest-environment happy-dom
/**
 * Keypad.test.ts — Unit tests for the Keypad component.
 */
import { describe, it, expect, vi } from 'vitest';
import { createKeypad } from './Keypad.js';
import { createRoundStore } from '../store/round.js';
import type { EffectHandlers } from '../store/round.js';

function makeHandlers(): EffectHandlers {
  return {
    playSfx: vi.fn(),
    speakWord: vi.fn().mockResolvedValue(undefined),
    spellLetters: vi.fn().mockResolvedValue(undefined),
    recordSrs: vi.fn(),
    scheduleTimer: vi.fn().mockReturnValue(() => {}),
  };
}

describe('createKeypad', () => {
  it('renders 26 letter key buttons', () => {
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const letterKeys = el.querySelectorAll('.key--letter');
    expect(letterKeys).toHaveLength(26);
  });

  it('renders a Backspace button', () => {
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const backspace = el.querySelector('[aria-label="Backspace"]');
    expect(backspace).not.toBeNull();
  });

  it('renders a Submit button', () => {
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const submit = el.querySelector('[aria-label="Submit answer"]');
    expect(submit).not.toBeNull();
  });

  it('dispatches LETTER event when a letter key is clicked', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const el = createKeypad({ store, onAnyPress: () => {} });

    // Start a round so LETTER events are accepted
    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    store.dispatch({ type: 'AUDIO_DONE' }); // transition to typing

    const qKey = el.querySelector('[aria-label="letter Q"]') as HTMLButtonElement;
    expect(qKey).not.toBeNull();
    qKey.click();

    expect(store.getState().attempt).toBe('q');
  });

  it('dispatches BACKSPACE event when backspace key is clicked', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const el = createKeypad({ store, onAnyPress: () => {} });

    // Build up an attempt
    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    store.dispatch({ type: 'AUDIO_DONE' });
    store.dispatch({ type: 'LETTER', letter: 'C' });
    expect(store.getState().attempt).toBe('c');

    const backspace = el.querySelector('[aria-label="Backspace"]') as HTMLButtonElement;
    backspace.click();
    expect(store.getState().attempt).toBe('');
  });

  it('dispatches SUBMIT event when submit key is clicked', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const el = createKeypad({ store, onAnyPress: () => {} });

    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    store.dispatch({ type: 'AUDIO_DONE' });
    store.dispatch({ type: 'LETTER', letter: 'C' });
    store.dispatch({ type: 'LETTER', letter: 'A' });
    store.dispatch({ type: 'LETTER', letter: 'T' });

    const submit = el.querySelector('[aria-label="Submit answer"]') as HTMLButtonElement;
    submit.click();

    // After correct submit, phase should be feedback-correct
    expect(store.getState().phase).toBe('feedback-correct');
  });

  it('calls onAnyPress for letter key clicks', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const pressSpy = vi.fn();
    const el = createKeypad({ store, onAnyPress: pressSpy });

    store.dispatch({ type: 'START', entry: { word: 'cat' }, mode: 'spell' });
    store.dispatch({ type: 'AUDIO_DONE' });

    const aKey = el.querySelector('[aria-label="letter A"]') as HTMLButtonElement;
    aKey.click();

    expect(pressSpy).toHaveBeenCalledOnce();
  });

  it('calls onAnyPress for backspace clicks', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const pressSpy = vi.fn();
    const el = createKeypad({ store, onAnyPress: pressSpy });

    const backspace = el.querySelector('[aria-label="Backspace"]') as HTMLButtonElement;
    backspace.click();

    expect(pressSpy).toHaveBeenCalledOnce();
  });
});

// ---------------------------------------------------------------------------
// Regression tests — Bug 1 (layout): keypad must use fluid --row-cols grid
// ---------------------------------------------------------------------------

describe('Keypad fluid layout regression (Bug 1 — mobile overflow)', () => {
  it('every .keypad__row has --row-cols set as an inline custom property', () => {
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const rows = Array.from(el.querySelectorAll('.keypad__row'));
    expect(rows.length).toBeGreaterThan(0);

    for (const row of rows) {
      const htmlRow = row as HTMLElement;
      // style.getPropertyValue returns the raw value set by setProperty
      const rowCols = htmlRow.style.getPropertyValue('--row-cols');
      expect(rowCols, `Expected --row-cols on row with ${htmlRow.children.length} children`).toBeTruthy();
      const n = parseInt(rowCols, 10);
      expect(Number.isFinite(n)).toBe(true);
      // Must match the actual number of child keys
      expect(n).toBe(htmlRow.children.length);
    }
  });

  it('QWERTY rows 1, 2, 3 have --row-cols matching key counts (10, 9, 7)', () => {
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const rows = Array.from(el.querySelectorAll('.keypad__row')) as HTMLElement[];
    // First 3 rows are the QWERTY rows
    const expectedCols = [10, 9, 7];
    for (let i = 0; i < expectedCols.length; i++) {
      const row = rows[i] as HTMLElement;
      const rowCols = parseInt(row.style.getPropertyValue('--row-cols'), 10);
      expect(rowCols).toBe(expectedCols[i]);
    }
  });

  it('bottom row (backspace + submit) has --row-cols of 2', () => {
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const rows = Array.from(el.querySelectorAll('.keypad__row')) as HTMLElement[];
    const bottomRow = rows[rows.length - 1] as HTMLElement;
    const rowCols = parseInt(bottomRow.style.getPropertyValue('--row-cols'), 10);
    expect(rowCols).toBe(2);
  });
});
