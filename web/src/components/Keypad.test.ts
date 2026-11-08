// @vitest-environment happy-dom
/**
 * Keypad.test.ts — Unit tests for the Keypad component.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createKeypad } from './Keypad.js';
import { createRoundStore } from '../store/round.js';
import type { EffectHandlers, RoundStore } from '../store/round.js';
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

/** A keypad wired to an idle Mystery store; letter presses play `onAnyPress` as the click. */
function build(store: RoundStore, onAnyPress: () => void = () => {}) {
  const mystery = createMysteryStore({
    playSfx: () => undefined,
    speakLetter: () => Promise.resolve(),
    speakWord: () => Promise.resolve(),
    scheduleTimer: () => () => undefined,
  });
  const router = createLetterRouter({ round: store, mystery, playClick: onAnyPress });
  return createKeypad({ store, mystery, router, onAnyPress });
}

describe('createKeypad', () => {
  it('renders 26 letter key buttons', () => {
    const store = createRoundStore(makeHandlers());
    const el = build(store);

    const letterKeys = el.querySelectorAll('.key--letter');
    expect(letterKeys).toHaveLength(26);
  });

  it('renders a Backspace button', () => {
    const store = createRoundStore(makeHandlers());
    const el = build(store);

    const backspace = el.querySelector('[aria-label="Backspace"]');
    expect(backspace).not.toBeNull();
  });

  it('renders a Submit button', () => {
    const store = createRoundStore(makeHandlers());
    const el = build(store);

    const submit = el.querySelector('[aria-label="Submit answer"]');
    expect(submit).not.toBeNull();
  });

  it('dispatches LETTER event when a letter key is clicked', () => {
    const handlers = makeHandlers();
    const store = createRoundStore(handlers);
    const el = build(store);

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
    const el = build(store);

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
    const el = build(store);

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
    const el = build(store, pressSpy);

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
    const el = build(store, pressSpy);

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
    const el = build(store);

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
    const el = build(store);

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
    const el = build(store);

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
    const el = build(store);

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
    const el = build(store);

    const rows = Array.from(el.querySelectorAll('.keypad__row')) as HTMLElement[];
    // 5 letter rows (A-F, G-L, M-R, S-X, Y-Z) + 1 action row = 6 total
    expect(rows).toHaveLength(6);
  });

  it('first four letter rows have --row-cols of 6 in narrow mode', () => {
    mockNarrow(true);
    const store = createRoundStore(makeHandlers());
    const el = build(store);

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
    const el = build(store);

    const rows = Array.from(el.querySelectorAll('.keypad__row')) as HTMLElement[];
    const yzRow = rows[4] as HTMLElement;
    const cols = parseInt(yzRow.style.getPropertyValue('--row-cols'), 10);
    expect(cols).toBe(2);
  });

  it('action row (last row) has --row-cols of 2 in narrow mode', () => {
    mockNarrow(true);
    const store = createRoundStore(makeHandlers());
    const el = build(store);

    const rows = Array.from(el.querySelectorAll('.keypad__row')) as HTMLElement[];
    const actionRow = rows[rows.length - 1] as HTMLElement;
    const cols = parseInt(actionRow.style.getPropertyValue('--row-cols'), 10);
    expect(cols).toBe(2);
  });

  it('all 26 letters still appear in A–Z order in narrow mode', () => {
    mockNarrow(true);
    const store = createRoundStore(makeHandlers());
    const el = build(store);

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
    const el = build(store);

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

// ---------------------------------------------------------------------------
// Mystery Word: tried-key states, ⌫ and ↵ (MYST-2.3, MYST-2.6, MYST-12)
// ---------------------------------------------------------------------------

describe('Keypad in a Mystery round', () => {
  function rig() {
    const store = createRoundStore(makeHandlers());
    const playSfx = vi.fn();
    const click = vi.fn();
    const mystery = createMysteryStore({
      playSfx,
      speakLetter: () => Promise.resolve(),
      speakWord: () => Promise.resolve(),
      scheduleTimer: () => () => undefined,
    });
    const router = createLetterRouter({ round: store, mystery, playClick: click });
    const onAnyPress = vi.fn();
    const keypad = createKeypad({ store, mystery, router, onAnyPress });
    const key = (l: string): HTMLButtonElement => keypad.querySelector(`[data-letter="${l}"]`) as HTMLButtonElement;
    const backspace = keypad.querySelector('[aria-label="Backspace"]') as HTMLButtonElement;
    const submit = keypad.querySelector('[aria-label="Submit answer"]') as HTMLButtonElement;
    const begin = (word = 'cat'): void => mystery.dispatch({ type: 'START', entry: { word }, stepMs: 120 });
    return { store, mystery, keypad, key, backspace, submit, begin, playSfx, click, onAnyPress };
  }

  it('keys are plain before a round and while Mystery is idle', () => {
    const { keypad } = rig();
    expect(keypad.querySelectorAll('[aria-disabled]')).toHaveLength(0);
    expect(keypad.querySelectorAll('.key__mark')).toHaveLength(0);
  });

  it('a hit key and a miss key show a mark, a class, aria-disabled and a name with the state', () => {
    const { key, mystery, begin } = rig();
    begin('cat');
    mystery.dispatch({ type: 'GUESS', letter: 'c' });
    mystery.dispatch({ type: 'GUESS', letter: 'b' });

    const c = key('C');
    expect(c.classList.contains('key--hit')).toBe(true);
    expect(c.getAttribute('aria-disabled')).toBe('true');
    expect(c.getAttribute('aria-label')).toBe('letter C, in the word');
    expect(c.querySelector('.key__mark')?.textContent).toBe('✓');
    expect(c.disabled).toBe(false); // stays focusable

    const b = key('B');
    expect(b.classList.contains('key--miss')).toBe(true);
    expect(b.getAttribute('aria-disabled')).toBe('true');
    expect(b.getAttribute('aria-label')).toBe('letter B, not in the word');
    expect(b.querySelector('.key__mark')?.textContent).toBe('✕');

    const a = key('A');
    expect(a.hasAttribute('aria-disabled')).toBe(false);
    expect(a.getAttribute('aria-label')).toBe('letter A');
  });

  it('all keys are plain again when the round ends and the store goes idle', () => {
    const { key, mystery, begin, keypad } = rig();
    begin('a');
    mystery.dispatch({ type: 'GUESS', letter: 'a' }); // solved
    expect(key('A').classList.contains('key--hit')).toBe(true);
    mystery.dispatch({ type: 'HOLD_DONE' });
    mystery.dispatch({ type: 'AUDIO_DONE' }); // idle
    expect(mystery.getState().phase).toBe('idle');
    expect(keypad.querySelectorAll('[aria-disabled]')).toHaveLength(0);
    expect(keypad.querySelectorAll('.key__mark')).toHaveLength(0);
    expect(key('A').getAttribute('aria-label')).toBe('letter A');
  });

  it('keys are plain when a new round starts', () => {
    const { key, mystery, begin } = rig();
    begin('a');
    mystery.dispatch({ type: 'GUESS', letter: 'a' });
    mystery.dispatch({ type: 'HOLD_DONE' });
    mystery.dispatch({ type: 'AUDIO_DONE' });
    begin('b');
    expect(key('A').hasAttribute('aria-disabled')).toBe(false);
    expect(key('A').classList.contains('key--hit')).toBe(false);
  });

  it('pressing a tried key dispatches a guess that changes nothing and plays nothing', () => {
    const { key, mystery, begin, playSfx, click } = rig();
    begin('cat');
    key('C').click();
    expect(playSfx).toHaveBeenCalledTimes(1); // the `found` sound of the first press
    const state = mystery.getState();
    key('C').click();
    expect(mystery.getState()).toBe(state);
    expect(playSfx).toHaveBeenCalledTimes(1);
    expect(click).not.toHaveBeenCalled(); // no key click in this mode
  });

  it('⌫ and ↵ do nothing and are aria-disabled only while Mystery is active', () => {
    const { store, backspace, submit, begin, mystery, onAnyPress } = rig();
    expect(backspace.hasAttribute('aria-disabled')).toBe(false);
    expect(submit.hasAttribute('aria-disabled')).toBe(false);

    begin('cat');
    expect(backspace.getAttribute('aria-disabled')).toBe('true');
    expect(submit.getAttribute('aria-disabled')).toBe('true');
    const roundBefore = store.getState();
    const mysteryBefore = mystery.getState();
    backspace.click();
    submit.click();
    expect(store.getState()).toBe(roundBefore);
    expect(mystery.getState()).toBe(mysteryBefore);
    expect(onAnyPress).not.toHaveBeenCalled();
  });

  it('both layouts keep 26 keys and mark tried keys', () => {
    const real = window.matchMedia;
    for (const narrow of [false, true]) {
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: (query: string) => ({ matches: narrow, media: query, addEventListener: () => {}, removeEventListener: () => {} }),
      });
      const { keypad, key, mystery, begin } = rig();
      begin('cat');
      mystery.dispatch({ type: 'GUESS', letter: 'z' });
      expect(keypad.querySelectorAll('.key--letter')).toHaveLength(26);
      expect(key('Z').classList.contains('key--miss')).toBe(true);
    }
    Object.defineProperty(window, 'matchMedia', { writable: true, configurable: true, value: real });
  });

  it('destroy() removes the subscription and is safe twice', () => {
    const { keypad, key, mystery, begin } = rig();
    keypad.destroy();
    begin('cat');
    mystery.dispatch({ type: 'GUESS', letter: 'c' });
    expect(key('C').hasAttribute('aria-disabled')).toBe(false); // no longer updated
    expect(() => keypad.destroy()).not.toThrow();
  });
});
