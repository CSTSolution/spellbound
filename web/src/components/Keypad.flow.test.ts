// @vitest-environment happy-dom
/**
 * Keypad.flow.test.ts — phone-fit: up to 479 px wide the keypad is one CSS
 * grid and the row wrappers draw nothing (`display: contents`), so the rows on
 * the screen come from the ORDER of the keys. This checks the order, and the
 * rows that grid auto-placement makes from it at 7 and at 6 columns.
 * Happy-dom has no layout; the real positions are measured by the human.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createKeypad } from './Keypad.js';
import { createRoundStore } from '../store/round.js';
import type { RoundStore } from '../store/round.js';
import { createMysteryStore } from '../store/mystery.js';
import { createLetterRouter } from '../lib/letter-input.js';

function makeStore(): RoundStore {
  return createRoundStore({
    playSfx: vi.fn(),
    speakWord: vi.fn().mockResolvedValue(undefined),
    spellLetters: vi.fn().mockResolvedValue(undefined),
    recordSrs: vi.fn(),
    scheduleTimer: vi.fn().mockReturnValue(() => {}),
  });
}

function build(): HTMLElement {
  const store = makeStore();
  const mystery = createMysteryStore({
    playSfx: () => undefined,
    speakLetter: () => Promise.resolve(),
    speakWord: () => Promise.resolve(),
    scheduleTimer: () => () => undefined,
  });
  const router = createLetterRouter({ round: store, mystery, playClick: () => undefined });
  return createKeypad({ store, mystery, router, onAnyPress: () => undefined });
}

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

/** The legend of each key in DOM order. */
function legends(keypad: HTMLElement): string[] {
  return Array.from(keypad.querySelectorAll('button')).map((b) => {
    const name = b.getAttribute('aria-label') ?? '';
    if (name === 'Backspace') return '⌫';
    if (name === 'Submit answer') return '↵';
    return name.replace(/^letter /, '').slice(0, 1);
  });
}

/** What grid auto-placement does with the keys: fill a row of `cols`, then the next. */
function flowRows(keys: readonly string[], cols: number): string[][] {
  const rows: string[][] = [];
  for (let i = 0; i < keys.length; i += cols) rows.push(keys.slice(i, i + cols));
  return rows;
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
const realMatchMedia = window.matchMedia;

afterEach(() => {
  Object.defineProperty(window, 'matchMedia', { writable: true, configurable: true, value: realMatchMedia });
});

describe.each([
  { name: 'standard mount layout', narrow: false },
  { name: 'narrow mount layout (< 360 px)', narrow: true },
])('Keypad key order — $name', ({ narrow }) => {
  it('lists A to Z, then ⌫, then ↵', () => {
    mockNarrow(narrow);
    expect(legends(build())).toEqual([...ALPHABET, '⌫', '↵']);
  });

  it('has 28 keys and every row wrapper holds only buttons', () => {
    mockNarrow(narrow);
    const keypad = build();
    expect(keypad.querySelectorAll('button')).toHaveLength(28);
    const rows = Array.from(keypad.querySelectorAll('.keypad__row'));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.parentElement).toBe(keypad);
      for (const child of Array.from(row.children)) expect(child.tagName).toBe('BUTTON');
    }
    // No stray element between the rows: `display: contents` rows are the only children.
    expect(Array.from(keypad.children).every((c) => c.classList.contains('keypad__row'))).toBe(true);
  });
});

describe('Keypad rows as drawn by the CSS grid (phone-fit)', () => {
  it('7 columns (360 to 479 px): four rows, with V W X Y Z ⌫ ↵ on the last', () => {
    mockNarrow(false);
    const rows = flowRows(legends(build()), 7);
    expect(rows).toEqual([
      ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
      ['H', 'I', 'J', 'K', 'L', 'M', 'N'],
      ['O', 'P', 'Q', 'R', 'S', 'T', 'U'],
      ['V', 'W', 'X', 'Y', 'Z', '⌫', '↵'],
    ]);
  });

  it('6 columns (below 360 px): five rows, with Y Z ⌫ ↵ on the last', () => {
    mockNarrow(true);
    const rows = flowRows(legends(build()), 6);
    expect(rows).toEqual([
      ['A', 'B', 'C', 'D', 'E', 'F'],
      ['G', 'H', 'I', 'J', 'K', 'L'],
      ['M', 'N', 'O', 'P', 'Q', 'R'],
      ['S', 'T', 'U', 'V', 'W', 'X'],
      ['Y', 'Z', '⌫', '↵'],
    ]);
  });

  it('the same flow holds when the standard DOM is drawn with 6 columns (a resize)', () => {
    mockNarrow(false);
    const rows = flowRows(legends(build()), 6);
    expect(rows.at(-1)).toEqual(['Y', 'Z', '⌫', '↵']);
  });

  it('the old per-row structure is unchanged (the --row-cols rows of the other widths)', () => {
    mockNarrow(false);
    const rows = Array.from(build().querySelectorAll<HTMLElement>('.keypad__row'));
    expect(rows.map((r) => r.style.getPropertyValue('--row-cols'))).toEqual(['7', '7', '7', '5', '2']);
  });
});
