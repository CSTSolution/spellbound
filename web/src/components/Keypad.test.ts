// @vitest-environment happy-dom
/**
 * Keypad.test.ts — Unit tests for the Keypad component.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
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

  it('A–Z letter rows have --row-cols matching key counts (7, 7, 7, 5)', () => {
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const rows = Array.from(el.querySelectorAll('.keypad__row')) as HTMLElement[];
    // First 4 rows are the alphabetical letter rows
    const expectedCols = [7, 7, 7, 5];
    for (let i = 0; i < expectedCols.length; i++) {
      const row = rows[i] as HTMLElement;
      const rowCols = parseInt(row.style.getPropertyValue('--row-cols'), 10);
      expect(rowCols, `Row ${i} should have ${expectedCols[i]} cols`).toBe(expectedCols[i]);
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

// ---------------------------------------------------------------------------
// A–Z alphabetical order test
// ---------------------------------------------------------------------------

describe('Keypad alphabetical layout', () => {
  it('keys appear in strict A–Z order across all letter rows', () => {
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const rows = Array.from(el.querySelectorAll('.keypad__row')) as HTMLElement[];
    // All rows except the last (action row) are letter rows
    const letterRows = rows.slice(0, rows.length - 1);

    const letters: string[] = [];
    for (const row of letterRows) {
      const keys = Array.from(row.querySelectorAll('.key--letter')) as HTMLButtonElement[];
      for (const key of keys) {
        const label = key.getAttribute('aria-label');
        // aria-label is "letter A", "letter B", etc.
        if (label !== null) {
          const letter = label.replace('letter ', '').trim();
          letters.push(letter);
        }
      }
    }

    expect(letters).toHaveLength(26);
    const expected = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    expect(letters).toEqual(expected);
  });
});

// ---------------------------------------------------------------------------
// Narrow-viewport 6-column mode (REQ-K5)
// ---------------------------------------------------------------------------

describe('Keypad narrow-viewport 6-column mode (< 360 px)', () => {
  // Save the real matchMedia so we can restore it after each test.
  const realMatchMedia = window.matchMedia;

  afterEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: realMatchMedia,
    });
  });

  /** Install a matchMedia stub that returns `matches` for all queries. */
  function mockNarrow(matches: boolean): void {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }

  it('uses 6 letter rows when matchMedia (max-width: 359px) matches', () => {
    mockNarrow(true);
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const rows = Array.from(el.querySelectorAll('.keypad__row')) as HTMLElement[];
    // 5 letter rows (A-F, G-L, M-R, S-X, Y-Z) + 1 action row = 6 total
    expect(rows).toHaveLength(6);
  });

  it('first four letter rows have --row-cols of 6 in narrow mode', () => {
    mockNarrow(true);
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const rows = Array.from(el.querySelectorAll('.keypad__row')) as HTMLElement[];
    // Rows 0–3 are 6-key rows
    for (let i = 0; i < 4; i++) {
      const row = rows.at(i);
      expect(row, `Row ${i} should exist`).toBeDefined();
      if (row === undefined) continue;
      const cols = parseInt(row.style.getPropertyValue('--row-cols'), 10);
      expect(cols, `Row ${i} should have 6 cols`).toBe(6);
    }
  });

  it('Y-Z row (row index 4) has --row-cols of 2 in narrow mode', () => {
    mockNarrow(true);
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const rows = Array.from(el.querySelectorAll('.keypad__row')) as HTMLElement[];
    const yzRow = rows[4] as HTMLElement;
    const cols = parseInt(yzRow.style.getPropertyValue('--row-cols'), 10);
    expect(cols).toBe(2);
  });

  it('action row (last row) has --row-cols of 2 in narrow mode', () => {
    mockNarrow(true);
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const rows = Array.from(el.querySelectorAll('.keypad__row')) as HTMLElement[];
    const actionRow = rows[rows.length - 1] as HTMLElement;
    const cols = parseInt(actionRow.style.getPropertyValue('--row-cols'), 10);
    expect(cols).toBe(2);
  });

  it('all 26 letters still appear in A–Z order in narrow mode', () => {
    mockNarrow(true);
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const rows = Array.from(el.querySelectorAll('.keypad__row')) as HTMLElement[];
    // All rows except the last (action row) are letter rows
    const letterRows = rows.slice(0, rows.length - 1);

    const letters: string[] = [];
    for (const row of letterRows) {
      const keys = Array.from(row.querySelectorAll('.key--letter')) as HTMLButtonElement[];
      for (const key of keys) {
        const label = key.getAttribute('aria-label');
        if (label !== null) {
          letters.push(label.replace('letter ', '').trim());
        }
      }
    }

    expect(letters).toHaveLength(26);
    expect(letters).toEqual('ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''));
  });

  it('uses standard 7-col layout when matchMedia does NOT match narrow', () => {
    mockNarrow(false);
    const store = createRoundStore(makeHandlers());
    const el = createKeypad({ store, onAnyPress: () => {} });

    const rows = Array.from(el.querySelectorAll('.keypad__row')) as HTMLElement[];
    // Standard layout: 4 letter rows + 1 action row = 5
    expect(rows).toHaveLength(5);

    const expectedCols = [7, 7, 7, 5];
    for (let i = 0; i < expectedCols.length; i++) {
      const row = rows.at(i);
      expect(row, `Row ${i} should exist`).toBeDefined();
      if (row === undefined) continue;
      const cols = parseInt(row.style.getPropertyValue('--row-cols'), 10);
      expect(cols, `Row ${i} should have ${expectedCols[i]} cols`).toBe(expectedCols[i]);
    }
  });
});
