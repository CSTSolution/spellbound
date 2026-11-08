/**
 * mystery-text.ts — The LCD view and the screen-reader announcement of a
 * Mystery Word round. Pure: plain strings built from the state.
 *
 * Wording is kind and simple (steering tone): short sentences, no idioms, no
 * shaming. The words that are never used are listed in MYST-4.4 and MYST-13.5
 * and checked by the wording test. The ghost is only appearing. A blank is
 * announced as "blank", never as a symbol (MYST-13.3).
 *
 * Refs: MYST-4.4, MYST-4.5, MYST-6.4, MYST-13.1 to MYST-13.5.
 */

import { MAX_WRONG, ghostStage, maskOf, missingCells, missingLetters, toLetter, triesLeft, wrongLetters } from './mystery.js';
import type { MysteryState } from './mystery.js';

export type CellView = {
  /** '' for a blank; capital letter for a letter; the character itself for a fixed cell. */
  readonly char: string;
  readonly kind: 'blank' | 'found' | 'fixed' | 'shown';
};

export type GhostMood = 'sleepy' | 'curious' | 'boo' | 'cheer';

export type MysteryView = {
  /** First LCD line. */
  readonly message: string;
  readonly cells: readonly CellView[];
  /** '' when there is no wrong letter or the round ended. */
  readonly wrongLine: string;
  /** '' after the round ended. */
  readonly leftLine: string;
  /** For the live region. */
  readonly announcement: string;
  /** 0 to 6. */
  readonly ghostStage: number;
  readonly ghostMood: GhostMood;
};

// ---------------------------------------------------------------------------
// Fixed wording
// ---------------------------------------------------------------------------

export const TEXT_FIND = 'FIND THE WORD!';
export const TEXT_SOLVED = 'YOU FOUND IT!';
export const TEXT_REVEAL = 'THE WORD WAS';

const EMPTY_VIEW: MysteryView = {
  message: '',
  cells: [],
  wrongLine: '',
  leftLine: '',
  announcement: '',
  ghostStage: 0,
  ghostMood: 'sleepy',
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function cellsOf(state: MysteryState, word: string): CellView[] {
  const chars = Array.from(word);
  const mask = maskOf(word, state.guessed);
  // In the reveal the first `shown` blank cells (left to right) are shown.
  const revealed = new Set(missingCells(state).slice(0, state.phase === 'reveal' ? state.shown : 0));
  return chars.map((ch, i): CellView => {
    const letter = toLetter(ch);
    if (letter === null) return { char: ch, kind: 'fixed' };
    if (mask[i] !== null) return { char: letter.toUpperCase(), kind: 'found' };
    if (revealed.has(i)) return { char: letter.toUpperCase(), kind: 'shown' };
    return { char: '', kind: 'blank' };
  });
}

function readCell(cell: CellView): string {
  if (cell.kind === 'blank') return 'blank';
  if (cell.kind === 'fixed') {
    if (cell.char === "'") return 'apostrophe';
    if (cell.char === '-') return 'hyphen';
  }
  return cell.char;
}

/** A mask as a list for a screen reader: `C, blank, blank, T`. */
function readMask(cells: readonly CellView[]): string {
  return cells.map(readCell).join(', ');
}

function triesText(n: number): string {
  return n === 1 ? '1 try left' : `${n.toString()} tries left`;
}

function capitals(letters: readonly string[]): string {
  return letters.map((l) => l.toUpperCase()).join(', ');
}

function moodOf(state: MysteryState, stage: number): GhostMood {
  switch (state.phase) {
    case 'solved':
      return 'cheer';
    case 'reveal':
      return 'boo';
    case 'guessing':
      if (stage <= 2) return 'sleepy';
      if (stage <= 4) return 'curious';
      return 'boo';
    default:
      return 'sleepy';
  }
}

// ---------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------

/** What the LCD shows and the live region says for a state. A function of the state only. */
export function viewOf(state: MysteryState): MysteryView {
  const target = state.target;
  if (state.phase === 'idle' || target === null) return EMPTY_VIEW;

  const word = target.word;
  const cells = cellsOf(state, word);
  const stage = Math.min(MAX_WRONG, Math.max(0, ghostStage(state)));
  const mood = moodOf(state, stage);

  if (state.phase === 'solved') {
    return {
      message: TEXT_SOLVED,
      cells,
      wrongLine: '',
      leftLine: '',
      announcement: `You found it! The word is ${word}.`,
      ghostStage: stage,
      ghostMood: mood,
    };
  }

  if (state.phase === 'reveal') {
    return {
      message: TEXT_REVEAL,
      cells,
      wrongLine: '',
      leftLine: '',
      // Does not depend on `shown`: the result is heard once, not once per cell.
      announcement: `The word was ${word}. Missing letters: ${capitals(missingLetters(state))}.`,
      ghostStage: stage,
      ghostMood: mood,
    };
  }

  // guessing
  const wrong = wrongLetters(state);
  const left = triesLeft(state);
  const wrongLine = wrong.length > 0 ? `NOT IN IT: ${wrong.map((l) => l.toUpperCase()).join(' ')}` : '';
  const leftLine = `TRIES LEFT: ${left.toString()}`;
  const mask = readMask(cells);
  const last = state.lastGuess;

  let message: string;
  let announcement: string;
  if (last === null) {
    const letterCount = cells.filter((c) => c.kind !== 'fixed').length;
    message = TEXT_FIND;
    announcement = `New word. ${letterCount.toString()} ${letterCount === 1 ? 'letter' : 'letters'}: ${mask}. ${triesText(left)}.`;
  } else if (last.hit) {
    const L = last.letter.toUpperCase();
    message = `YES! ${L} IS IN IT`;
    announcement = `Yes! ${L} is in the word: ${mask}. ${triesText(left)}.`;
  } else {
    const L = last.letter.toUpperCase();
    message = `NO ${L}. TRY ANOTHER!`;
    announcement = `No ${L}. ${mask}. Not in the word: ${capitals(wrong)}. ${triesText(left)}.`;
  }

  return { message, cells, wrongLine, leftLine, announcement, ghostStage: stage, ghostMood: mood };
}
