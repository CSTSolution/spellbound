/**
 * mystery.ts — Pure reducer and helpers for one Mystery Word round.
 *
 * A word is hidden as one blank per letter. The child guesses one letter at a
 * time. A hit shows the letter everywhere it occurs; a miss makes the friendly
 * ghost appear a little more (stage 0 to 6). The round is solved when every
 * letter is found before the 6th miss; the 6th miss shows the missing cells
 * one at a time and the toy says the word.
 *
 * No timers, no audio, no I/O, no DOM, no clock, no random. Side effects are
 * plain MysteryEffect objects for the caller to run. There is deliberately no
 * effect that records practice (MYST-10.2): the type cannot express it.
 *
 * Letters are exactly the 26 ASCII letters, compared by char code, never by
 * toLowerCase or a case-insensitive regex (MYST-1.6, design D10).
 *
 * Refs: MYST-1 to MYST-7, MYST-10.2, MYST-16.1.
 */

import type { WordEntry } from '../types/index.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Misses before the ghost is fully there. */
export const MAX_WRONG = 6;
/** Pace of the end-of-round reveal, in ms per missing cell. */
export const REVEAL_STEP_MS = 120;
/** Hold after the round is solved or the last missing cell is shown, in ms. */
export const HOLD_MS = 2000;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type MysteryPhase = 'idle' | 'guessing' | 'solved' | 'reveal';

export type MysteryState = {
  readonly phase: MysteryPhase;
  readonly target: WordEntry | null;
  /** Distinct letters guessed, lower case, in the order guessed. */
  readonly guessed: readonly string[];
  /** The last accepted guess (for the message and announcement). */
  readonly lastGuess: { readonly letter: string; readonly hit: boolean } | null;
  /** In `reveal`: how many of the missing cells are shown. 0 outside reveal. */
  readonly shown: number;
  /** Pace of the reveal in ms; 0 = all at once. Set by START. */
  readonly stepMs: number;
  /** End gate: the hold timer has fired. */
  readonly holdDone: boolean;
  /** End gate: the voice of the word is done, failed or skipped. */
  readonly audioDone: boolean;
};

export type MysteryEvent =
  | { type: 'START'; entry: WordEntry; stepMs: number }
  | { type: 'GUESS'; letter: string }
  | { type: 'REVEAL_STEP' }
  | { type: 'HOLD_DONE' }
  | { type: 'AUDIO_DONE' }
  /** mode-switch-now: end a `guessing` round without finishing it. */
  | { type: 'CANCEL' };

export type MysterySfx = 'found' | 'spook' | 'correct' | 'reveal';

export type MysteryEffect =
  | { type: 'sfx'; name: MysterySfx }
  | { type: 'speakLetter'; letter: string }
  | { type: 'speakWord'; entry: WordEntry }
  | { type: 'timer'; ms: number; event: MysteryEvent }
  /**
   * Forget the round (mode-switch-now): cancel its timers, ignore its late
   * voice, stop the voice. Run by the store before listeners are told.
   */
  | { type: 'drop' };

export const INITIAL_MYSTERY_STATE: MysteryState = {
  phase: 'idle',
  target: null,
  guessed: [],
  lastGuess: null,
  shown: 0,
  stepMs: 0,
  holdDone: false,
  audioDone: false,
};

/** One cell of the mask: null = blank, otherwise the text to show. */
export type Mask = readonly (string | null)[];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** True for exactly one code unit in A–Z or a–z. */
export function isLetter(ch: string): boolean {
  if (ch.length !== 1) return false;
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
}

/** 'A' → 'a'; anything that is not exactly one ASCII letter → null. */
export function toLetter(input: string): string | null {
  if (!isLetter(input)) return null;
  const c = input.charCodeAt(0);
  return String.fromCharCode(c <= 90 ? c + 32 : c);
}

/** Distinct lower-case letters of a word, in first-seen order. */
export function wordLetters(word: string): string[] {
  const out: string[] = [];
  for (const ch of Array.from(word)) {
    const l = toLetter(ch);
    if (l !== null && !out.includes(l)) out.push(l);
  }
  return out;
}

/** True when the word has at least one letter (MYST-1.4). */
export function hasGuessableLetter(word: string): boolean {
  for (const ch of Array.from(word)) {
    if (isLetter(ch)) return true;
  }
  return false;
}

/**
 * The cells of a word: a letter that was guessed is shown as its capital, a
 * letter not guessed is null (blank), any other character is shown as it is.
 */
export function maskOf(word: string, guessed: readonly string[]): Mask {
  return Array.from(word).map((ch) => {
    const l = toLetter(ch);
    if (l === null) return ch;
    return guessed.includes(l) ? l.toUpperCase() : null;
  });
}

/** Letters of the word that were not guessed yet, first-seen order. */
export function missingLetters(state: MysteryState): string[] {
  if (state.target === null) return [];
  return wordLetters(state.target.word).filter((l) => !state.guessed.includes(l));
}

/** Guessed letters that are not in the word, in the order guessed. */
export function wrongLetters(state: MysteryState): string[] {
  if (state.target === null) return [];
  const inWord = wordLetters(state.target.word);
  return state.guessed.filter((l) => !inWord.includes(l));
}

export function wrongCount(state: MysteryState): number {
  return wrongLetters(state).length;
}

export function triesLeft(state: MysteryState): number {
  return MAX_WRONG - wrongCount(state);
}

/** The ghost stage always equals the wrong count (MYST-4.2). */
export function ghostStage(state: MysteryState): number {
  return wrongCount(state);
}

export function isSolved(state: MysteryState): boolean {
  return state.phase === 'solved';
}

/** Indexes of the blank cells, left to right. */
export function missingCells(state: MysteryState): number[] {
  if (state.target === null) return [];
  const out: number[] = [];
  maskOf(state.target.word, state.guessed).forEach((cell, i) => {
    if (cell === null) out.push(i);
  });
  return out;
}

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

type Result = { state: MysteryState; effects: MysteryEffect[] };

function unchanged(state: MysteryState): Result {
  return { state, effects: [] };
}

function cleanStepMs(stepMs: number): number {
  return typeof stepMs === 'number' && Number.isFinite(stepMs) && stepMs >= 0 ? Math.floor(stepMs) : 0;
}

/** The end gate is open when the round is solved, or the reveal shows every missing cell. */
function isEnded(state: MysteryState): boolean {
  if (state.phase === 'solved') return true;
  return state.phase === 'reveal' && state.shown >= missingCells(state).length;
}

function applyGate(state: MysteryState, patch: Partial<MysteryState>): Result {
  const next: MysteryState = { ...state, ...patch };
  if (next.holdDone && next.audioDone) {
    return { state: INITIAL_MYSTERY_STATE, effects: [] };
  }
  return { state: next, effects: [] };
}

/**
 * Pure reducer. Returns a new state and an array of effects. When an event
 * changes nothing it returns the same state object and no effects.
 */
export function mysteryReducer(state: MysteryState, event: MysteryEvent): Result {
  switch (event.type) {
    // -----------------------------------------------------------------------
    case 'START': {
      if (state.phase !== 'idle') return unchanged(state);
      if (!hasGuessableLetter(event.entry.word)) return unchanged(state);
      return {
        state: {
          phase: 'guessing',
          target: event.entry,
          guessed: [],
          lastGuess: null,
          shown: 0,
          stepMs: cleanStepMs(event.stepMs),
          holdDone: false,
          audioDone: false,
        },
        effects: [],
      };
    }

    // -----------------------------------------------------------------------
    case 'GUESS': {
      if (state.phase !== 'guessing' || state.target === null) return unchanged(state);
      const letter = toLetter(event.letter);
      if (letter === null || state.guessed.includes(letter)) return unchanged(state);

      const target = state.target;
      const hit = wordLetters(target.word).includes(letter);
      const guessed = [...state.guessed, letter];
      const base: MysteryState = { ...state, guessed, lastGuess: { letter, hit } };

      if (hit) {
        if (missingLetters(base).length === 0) {
          return {
            state: { ...base, phase: 'solved' },
            effects: [
              { type: 'sfx', name: 'correct' },
              { type: 'speakWord', entry: target },
              { type: 'timer', ms: HOLD_MS, event: { type: 'HOLD_DONE' } },
            ],
          };
        }
        return {
          state: base,
          effects: [
            { type: 'sfx', name: 'found' },
            { type: 'speakLetter', letter },
          ],
        };
      }

      if (wrongCount(base) < MAX_WRONG) {
        return { state: base, effects: [{ type: 'sfx', name: 'spook' }] };
      }

      // The 6th miss: the gentle reveal.
      if (base.stepMs === 0) {
        const revealed: MysteryState = { ...base, phase: 'reveal', shown: missingCells(base).length };
        return {
          state: revealed,
          effects: [
            { type: 'sfx', name: 'reveal' },
            { type: 'speakWord', entry: target },
            { type: 'timer', ms: HOLD_MS, event: { type: 'HOLD_DONE' } },
          ],
        };
      }
      return {
        state: { ...base, phase: 'reveal', shown: 0 },
        effects: [
          { type: 'sfx', name: 'reveal' },
          { type: 'timer', ms: base.stepMs, event: { type: 'REVEAL_STEP' } },
        ],
      };
    }

    // -----------------------------------------------------------------------
    case 'REVEAL_STEP': {
      if (state.phase !== 'reveal' || state.target === null) return unchanged(state);
      const total = missingCells(state).length;
      if (state.shown >= total) return unchanged(state);
      const next: MysteryState = { ...state, shown: state.shown + 1 };
      if (next.shown >= total) {
        return {
          state: next,
          effects: [
            { type: 'speakWord', entry: state.target },
            { type: 'timer', ms: HOLD_MS, event: { type: 'HOLD_DONE' } },
          ],
        };
      }
      return {
        state: next,
        effects: [{ type: 'timer', ms: state.stepMs, event: { type: 'REVEAL_STEP' } }],
      };
    }

    // -----------------------------------------------------------------------
    case 'HOLD_DONE': {
      if (!isEnded(state) || state.holdDone) return unchanged(state);
      return applyGate(state, { holdDone: true });
    }

    // -----------------------------------------------------------------------
    case 'AUDIO_DONE': {
      if (!isEnded(state) || state.audioDone) return unchanged(state);
      return applyGate(state, { audioDone: true });
    }

    // -----------------------------------------------------------------------
    case 'CANCEL': {
      // mode-switch-now: only a round being guessed can be dropped. In `solved`
      // and `reveal` the outcome finishes (MS-5). Not a finished round: no gate.
      if (state.phase !== 'guessing') return unchanged(state);
      return { state: INITIAL_MYSTERY_STATE, effects: [{ type: 'drop' }] };
    }

    // -----------------------------------------------------------------------
    default: {
      const _exhaustive: never = event;
      void _exhaustive;
      return unchanged(state);
    }
  }
}
