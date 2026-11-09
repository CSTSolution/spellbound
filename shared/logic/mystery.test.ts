/**
 * mystery.test.ts — Unit and property-based tests for the Mystery helpers and
 * reducer (properties P1 to P11 of the mystery-word design, section 8).
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  HOLD_MS,
  INITIAL_MYSTERY_STATE,
  MAX_WRONG,
  REVEAL_STEP_MS,
  ghostStage,
  hasGuessableLetter,
  isLetter,
  isSolved,
  maskOf,
  missingCells,
  missingLetters,
  mysteryReducer,
  toLetter,
  triesLeft,
  wordLetters,
  wrongCount,
  wrongLetters,
} from './mystery.js';
import type { MysteryEffect, MysteryEvent, MysteryState } from './mystery.js';
import type { WordEntry } from '../types/index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const entry = (word: string): WordEntry => ({ word });

function start(word: string, stepMs = REVEAL_STEP_MS): MysteryState {
  return mysteryReducer(INITIAL_MYSTERY_STATE, { type: 'START', entry: entry(word), stepMs }).state;
}

function guess(state: MysteryState, letter: string) {
  return mysteryReducer(state, { type: 'GUESS', letter });
}

/** Feed guesses; return the final state and the result of every step. */
function feedGuesses(state: MysteryState, letters: readonly string[]) {
  let s = state;
  const steps: { before: MysteryState; state: MysteryState; effects: MysteryEffect[] }[] = [];
  for (const l of letters) {
    const r = guess(s, l);
    steps.push({ before: s, state: r.state, effects: r.effects });
    s = r.state;
  }
  return { state: s, steps };
}

const MISSES = ['q', 'x', 'z', 'w', 'v', 'j'] as const;

/** Reach the 6th miss of `word` (a word that has none of MISSES). */
function toSixthMiss(word: string, stepMs = REVEAL_STEP_MS) {
  return feedGuesses(start(word, stepMs), MISSES);
}

const REF_LETTER = /^[A-Za-z]$/;

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

const wordChars = [
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ',
  "'",
  '-',
  '\u212A', // Kelvin sign
  'é',
  '1',
  ' ',
];
const arbWord: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...wordChars), { minLength: 1, maxLength: 14 })
  .map((a) => a.join(''))
  .filter((w) => /[A-Za-z]/.test(w));

const guessInputs = [
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ',
  '1',
  ' ',
  '',
  'ab',
  '\u212A',
  'é',
  "'",
];
const arbGuess: fc.Arbitrary<string> = fc.constantFrom(...guessInputs);
const arbGuesses = fc.array(arbGuess, { maxLength: 40 });

/** A word over a–e with ' and -, and at least one letter. */
const arbAeWord: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', 'b', 'c', 'd', 'e', "'", '-'), { minLength: 1, maxLength: 10 })
  .map((a) => a.join(''))
  .filter((w) => /[a-e]/.test(w));

// ---------------------------------------------------------------------------
// Helpers: unit tests
// ---------------------------------------------------------------------------

describe('isLetter / toLetter', () => {
  it('accepts exactly the 26 ASCII letters in both cases', () => {
    for (const ch of 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      expect(isLetter(ch)).toBe(true);
    }
    expect(toLetter('A')).toBe('a');
    expect(toLetter('z')).toBe('z');
  });

  it('rejects the Kelvin sign, accented letters, digits, symbols, empty and long input', () => {
    for (const ch of ['\u212A', 'é', 'ß', '1', "'", '-', ' ', '', 'ab', '@', '[', '`', '{']) {
      expect(isLetter(ch)).toBe(false);
      expect(toLetter(ch)).toBeNull();
    }
  });
});

describe('wordLetters / hasGuessableLetter', () => {
  it('lists distinct lower-case letters in first-seen order', () => {
    expect(wordLetters("It's-a Tit")).toEqual(['i', 't', 's', 'a']);
  });

  it('ignores the Kelvin sign and accented letters', () => {
    expect(wordLetters('\u212Aé')).toEqual([]);
    expect(hasGuessableLetter('\u212Aé')).toBe(false);
  });

  it('is false for an empty word and for a word with no letter', () => {
    expect(hasGuessableLetter('')).toBe(false);
    expect(hasGuessableLetter("'-'")).toBe(false);
    expect(hasGuessableLetter('123')).toBe(false);
    expect(hasGuessableLetter("'a")).toBe(true);
  });
});

describe('maskOf', () => {
  it('shows blanks, found capitals and fixed cells', () => {
    expect(maskOf("don't", ['o', 't'])).toEqual([null, 'O', null, "'", 'T']);
    expect(maskOf('well-known', ['w'])).toEqual(['W', null, null, null, '-', null, null, null, 'W', null]);
  });

  it('matches mixed case without regard to case', () => {
    expect(maskOf('CaT', ['c', 'a'])).toEqual(['C', 'A', null]);
  });

  it('keeps the Kelvin sign and an accented letter as fixed cells', () => {
    expect(maskOf('\u212Aé', [])).toEqual(['\u212A', 'é']);
  });

  it('gives an empty mask for an empty word', () => {
    expect(maskOf('', ['a'])).toEqual([]);
  });
});

describe('state selectors', () => {
  it('count wrong letters, tries and stage from guessed and target', () => {
    const { state } = feedGuesses(start('cat'), ['c', 'x', 'q', 'A']);
    expect(wrongLetters(state)).toEqual(['x', 'q']);
    expect(wrongCount(state)).toBe(2);
    expect(triesLeft(state)).toBe(4);
    expect(ghostStage(state)).toBe(2);
    expect(missingLetters(state)).toEqual(['t']);
    expect(missingCells(state)).toEqual([2]);
    expect(isSolved(state)).toBe(false);
  });

  it('are empty for the idle state', () => {
    expect(wrongLetters(INITIAL_MYSTERY_STATE)).toEqual([]);
    expect(missingLetters(INITIAL_MYSTERY_STATE)).toEqual([]);
    expect(missingCells(INITIAL_MYSTERY_STATE)).toEqual([]);
    expect(triesLeft(INITIAL_MYSTERY_STATE)).toBe(MAX_WRONG);
  });
});

// ---------------------------------------------------------------------------
// P1 — Mask
// ---------------------------------------------------------------------------

describe('P1: mask', () => {
  it('has one item per character; blank exactly for unguessed ASCII letters', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 20 }),
        fc.array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'), { maxLength: 10 }),
        (word, raw) => {
          const guessed = [...new Set(raw)];
          const chars = Array.from(word);
          const mask = maskOf(word, guessed);
          expect(mask).toHaveLength(chars.length);
          chars.forEach((ch, i) => {
            const cell = mask[i];
            if (REF_LETTER.test(ch)) {
              const lower = ch.toLowerCase();
              expect(cell).toBe(guessed.includes(lower) ? lower.toUpperCase() : null);
            } else {
              expect(cell).toBe(ch);
            }
          });
        },
      ),
      { numRuns: 300 },
    );
  });

  it('shows exactly the guessed letters that are in the word', () => {
    fc.assert(
      fc.property(arbWord, arbGuesses, (word, guesses) => {
        const { state } = feedGuesses(start(word), guesses);
        const shown = new Set(
          maskOf(word, state.guessed)
            .filter((c): c is string => c !== null && REF_LETTER.test(c))
            .map((c) => c.toLowerCase()),
        );
        // ASCII letters only: the Kelvin sign lower-cases to 'k' in JS but is a fixed cell here.
        const asciiWord = word.replace(/[^A-Za-z]/g, '').toLowerCase();
        const expected = new Set(state.guessed.filter((l) => asciiWord.includes(l)));
        expect(shown).toEqual(expected);
      }),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// Reducer: one unit test per row of the table (design 3.3)
// ---------------------------------------------------------------------------

describe('reducer — START', () => {
  it('idle + a word with a letter starts a round with no effects', () => {
    const { state, effects } = mysteryReducer(INITIAL_MYSTERY_STATE, {
      type: 'START',
      entry: entry('cat'),
      stepMs: 120,
    });
    expect(state.phase).toBe('guessing');
    expect(state.target).toEqual(entry('cat'));
    expect(state.guessed).toEqual([]);
    expect(state.lastGuess).toBeNull();
    expect(state.shown).toBe(0);
    expect(state.stepMs).toBe(120);
    expect(state.holdDone).toBe(false);
    expect(state.audioDone).toBe(false);
    expect(wrongCount(state)).toBe(0);
    expect(ghostStage(state)).toBe(0);
    expect(triesLeft(state)).toBe(6);
    expect(effects).toEqual([]); // the word is not said at the start (MYST-1.2)
  });

  it('is ignored for a word with no letter', () => {
    for (const w of ['', "'-'", '123', '\u212A']) {
      const r = mysteryReducer(INITIAL_MYSTERY_STATE, { type: 'START', entry: entry(w), stepMs: 120 });
      expect(r.state).toBe(INITIAL_MYSTERY_STATE);
      expect(r.effects).toEqual([]);
    }
  });

  it('is ignored in a phase other than idle', () => {
    const guessing = start('cat');
    const r = mysteryReducer(guessing, { type: 'START', entry: entry('dog'), stepMs: 0 });
    expect(r.state).toBe(guessing);
    expect(r.effects).toEqual([]);
  });

  it('turns a stepMs that is not a finite number ≥ 0 into 0', () => {
    for (const bad of [NaN, Infinity, -Infinity, -5]) {
      expect(start('cat', bad).stepMs).toBe(0);
    }
    expect(start('cat', 119.9).stepMs).toBe(119);
  });
});

describe('reducer — GUESS', () => {
  it('hit with letters still missing: found sound and the letter clip', () => {
    const { state, effects } = guess(start('cat'), 'A');
    expect(state.phase).toBe('guessing');
    expect(state.guessed).toEqual(['a']);
    expect(state.lastGuess).toEqual({ letter: 'a', hit: true });
    expect(effects).toEqual([
      { type: 'sfx', name: 'found' },
      { type: 'speakLetter', letter: 'a' },
    ]);
    expect(wrongCount(state)).toBe(0);
  });

  it('hit shows the letter in every place', () => {
    const { state } = guess(start('banana'), 'a');
    expect(maskOf('banana', state.guessed)).toEqual([null, 'A', null, 'A', null, 'A']);
  });

  it('finishing hit: solved, cheer, the word, one hold timer, no letter clip', () => {
    const { state } = feedGuesses(start('cat'), ['c', 'a']);
    const { state: solved, effects } = guess(state, 't');
    expect(solved.phase).toBe('solved');
    expect(isSolved(solved)).toBe(true);
    expect(effects).toEqual([
      { type: 'sfx', name: 'correct' },
      { type: 'speakWord', entry: entry('cat') },
      { type: 'timer', ms: HOLD_MS, event: { type: 'HOLD_DONE' } },
    ]);
  });

  it('miss below the 6th: gentle sound only, the ghost goes up one stage', () => {
    const { state, effects } = guess(start('cat'), 'x');
    expect(state.phase).toBe('guessing');
    expect(state.lastGuess).toEqual({ letter: 'x', hit: false });
    expect(wrongLetters(state)).toEqual(['x']);
    expect(ghostStage(state)).toBe(1);
    expect(effects).toEqual([{ type: 'sfx', name: 'spook' }]);
  });

  it('6th miss with stepMs: reveal starts, nothing shown yet, first step timer', () => {
    const { state, steps } = toSixthMiss('cat');
    const last = steps[steps.length - 1];
    expect(state.phase).toBe('reveal');
    expect(state.shown).toBe(0);
    expect(ghostStage(state)).toBe(6);
    expect(last?.effects).toEqual([
      { type: 'sfx', name: 'reveal' },
      { type: 'timer', ms: REVEAL_STEP_MS, event: { type: 'REVEAL_STEP' } },
    ]);
  });

  it('6th miss with stepMs 0: all cells at once, the word, one hold timer', () => {
    const { state, steps } = toSixthMiss('cat', 0);
    const last = steps[steps.length - 1];
    expect(state.phase).toBe('reveal');
    expect(state.shown).toBe(3);
    expect(last?.effects).toEqual([
      { type: 'sfx', name: 'reveal' },
      { type: 'speakWord', entry: entry('cat') },
      { type: 'timer', ms: HOLD_MS, event: { type: 'HOLD_DONE' } },
    ]);
  });

  it('a repeated guess (any case) changes nothing', () => {
    const s1 = guess(start('cat'), 'c').state;
    for (const again of ['c', 'C']) {
      const r = guess(s1, again);
      expect(r.state).toBe(s1);
      expect(r.effects).toEqual([]);
    }
    const s2 = guess(s1, 'x').state;
    const r = guess(s2, 'X');
    expect(r.state).toBe(s2);
    expect(r.effects).toEqual([]);
  });

  it('input that is not a letter changes nothing', () => {
    const s = start('cat');
    for (const bad of ['1', ' ', '', 'ab', '\u212A', 'é', "'"]) {
      const r = guess(s, bad);
      expect(r.state).toBe(s);
      expect(r.effects).toEqual([]);
    }
  });

  it('a guess in idle, solved or reveal changes nothing', () => {
    const idle = guess(INITIAL_MYSTERY_STATE, 'a');
    expect(idle.state).toBe(INITIAL_MYSTERY_STATE);
    const solved = feedGuesses(start('a'), ['a']).state;
    expect(solved.phase).toBe('solved');
    expect(guess(solved, 'b').state).toBe(solved);
    const reveal = toSixthMiss('cat').state;
    expect(guess(reveal, 'c').state).toBe(reveal);
    expect(guess(reveal, 'c').effects).toEqual([]);
  });

  it('the Kelvin sign is not the letter k', () => {
    const s = start('kit');
    const r = guess(s, '\u212A');
    expect(r.state).toBe(s);
  });

  it('a word with only fixed cells besides letters keeps them shown from the start', () => {
    const s = start("it's");
    expect(maskOf("it's", s.guessed)).toEqual([null, null, "'", null]);
  });
});

describe('reducer — reveal and the end gate', () => {
  it('reveals a five-letter word step by step, 120 ms apart, then says the word once', () => {
    const word = 'apple';
    const { state: atSixth } = toSixthMiss(word);
    let s = atSixth;
    expect(missingCells(s)).toEqual([0, 1, 2, 3, 4]);
    const spoken: number[] = [];
    for (let i = 1; i <= 5; i += 1) {
      const r = mysteryReducer(s, { type: 'REVEAL_STEP' });
      s = r.state;
      expect(s.shown).toBe(i);
      if (i < 5) {
        expect(r.effects).toEqual([{ type: 'timer', ms: 120, event: { type: 'REVEAL_STEP' } }]);
      } else {
        expect(r.effects).toEqual([
          { type: 'speakWord', entry: entry(word) },
          { type: 'timer', ms: HOLD_MS, event: { type: 'HOLD_DONE' } },
        ]);
      }
      spoken.push(r.effects.filter((e) => e.type === 'speakWord').length);
    }
    expect(spoken).toEqual([0, 0, 0, 0, 1]);
    // Nothing more to show.
    const extra = mysteryReducer(s, { type: 'REVEAL_STEP' });
    expect(extra.state).toBe(s);
    expect(extra.effects).toEqual([]);
  });

  it('shows only the blank cells when some letters were found', () => {
    const { state } = feedGuesses(start('cat'), ['a', ...MISSES]);
    expect(state.phase).toBe('reveal');
    expect(missingCells(state)).toEqual([0, 2]);
  });

  it('ends only when both the hold and the voice are done, in either order', () => {
    const solved = feedGuesses(start('a'), ['a']).state;

    const holdFirst = mysteryReducer(solved, { type: 'HOLD_DONE' });
    expect(holdFirst.state.holdDone).toBe(true);
    expect(holdFirst.state.phase).toBe('solved');
    expect(mysteryReducer(holdFirst.state, { type: 'HOLD_DONE' }).state).toBe(holdFirst.state);
    expect(mysteryReducer(holdFirst.state, { type: 'AUDIO_DONE' }).state).toBe(INITIAL_MYSTERY_STATE);

    const audioFirst = mysteryReducer(solved, { type: 'AUDIO_DONE' });
    expect(audioFirst.state.audioDone).toBe(true);
    expect(audioFirst.state.phase).toBe('solved');
    expect(mysteryReducer(audioFirst.state, { type: 'AUDIO_DONE' }).state).toBe(audioFirst.state);
    expect(mysteryReducer(audioFirst.state, { type: 'HOLD_DONE' }).state).toBe(INITIAL_MYSTERY_STATE);
  });

  it('the same gate ends a reveal once every missing cell is shown', () => {
    const { state } = toSixthMiss('go', 0);
    const a = mysteryReducer(state, { type: 'AUDIO_DONE' }).state;
    expect(mysteryReducer(a, { type: 'HOLD_DONE' }).state).toBe(INITIAL_MYSTERY_STATE);
  });

  it('stray end events change nothing in any other phase', () => {
    const guessing = start('cat');
    const unfinished = toSixthMiss('cat').state;
    for (const s of [INITIAL_MYSTERY_STATE, guessing, unfinished]) {
      for (const type of ['HOLD_DONE', 'AUDIO_DONE', 'REVEAL_STEP'] as const) {
        if (type === 'REVEAL_STEP' && s === unfinished) continue;
        const r = mysteryReducer(s, { type });
        expect(r.state).toBe(s);
        expect(r.effects).toEqual([]);
      }
    }
    // An end event in an unfinished reveal does not end it.
    for (const type of ['HOLD_DONE', 'AUDIO_DONE'] as const) {
      expect(mysteryReducer(unfinished, { type }).state).toBe(unfinished);
    }
    // REVEAL_STEP outside reveal.
    expect(mysteryReducer(guessing, { type: 'REVEAL_STEP' }).state).toBe(guessing);
  });
});

// ---------------------------------------------------------------------------
// P2 — Wrong count
// ---------------------------------------------------------------------------

describe('P2: wrong count', () => {
  it('equals the number of distinct guessed letters not in the word, at most 6', () => {
    fc.assert(
      fc.property(arbWord, arbGuesses, (word, guesses) => {
        const asciiWord = word.replace(/[^A-Za-z]/g, '').toLowerCase();
        let s = start(word);
        for (const g of guesses) {
          s = guess(s, g).state;
          const ref = new Set(s.guessed.filter((l) => !asciiWord.includes(l)));
          expect(wrongCount(s)).toBe(ref.size);
          expect(wrongCount(s)).toBeLessThanOrEqual(MAX_WRONG);
          expect(triesLeft(s)).toBe(MAX_WRONG - ref.size);
        }
      }),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// P3 — Repeats and late guesses change nothing
// ---------------------------------------------------------------------------

describe('P3: repeats and late guesses change nothing', () => {
  it('returns the same state object and no effects', () => {
    fc.assert(
      fc.property(arbWord, arbGuesses, arbGuesses, (word, first, second) => {
        const { state: s1 } = feedGuesses(start(word), first);
        for (const g of second) {
          const before = guess(s1, g);
          const letter = toLetter(g);
          const repeated = letter !== null && s1.guessed.includes(letter);
          if (s1.phase !== 'guessing' || letter === null || repeated) {
            expect(before.state).toBe(s1);
            expect(before.effects).toEqual([]);
          }
        }
      }),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// P4 — Solved exactly when; P5 — the round ends within 26 guesses
// ---------------------------------------------------------------------------

describe('P4: solved exactly when', () => {
  it('follows a plain reference model and is never both solved and revealed', () => {
    fc.assert(
      fc.property(arbWord, arbGuesses, (word, guesses) => {
        const asciiLetters = new Set(word.replace(/[^A-Za-z]/g, '').toLowerCase());
        const refGuessed: string[] = [];
        let refPhase: 'guessing' | 'solved' | 'reveal' = 'guessing';
        let s = start(word);
        for (const g of guesses) {
          s = guess(s, g).state;
          if (refPhase === 'guessing' && REF_LETTER.test(g)) {
            const c = g.toLowerCase();
            if (!refGuessed.includes(c)) {
              refGuessed.push(c);
              const wrong = refGuessed.filter((l) => !asciiLetters.has(l)).length;
              const missing = [...asciiLetters].filter((l) => !refGuessed.includes(l)).length;
              if (missing === 0) refPhase = 'solved';
              else if (wrong === MAX_WRONG) refPhase = 'reveal';
            }
          }
          expect(s.phase).toBe(refPhase);
          if (s.phase === 'solved') {
            expect(missingLetters(s)).toEqual([]);
            expect(wrongCount(s)).toBeLessThan(MAX_WRONG);
          }
          if (s.phase === 'reveal') {
            expect(wrongCount(s)).toBe(MAX_WRONG);
            expect(missingLetters(s).length).toBeGreaterThan(0);
          }
          if (s.phase === 'guessing') {
            expect(missingLetters(s).length).toBeGreaterThan(0);
            expect(wrongCount(s)).toBeLessThan(MAX_WRONG);
          }
        }
      }),
      { numRuns: 300 },
    );
  });
});

describe('P5: the round ends within 26 guesses', () => {
  it('leaves guessing at the first guess that completes the word or is the 6th miss', () => {
    fc.assert(
      fc.property(arbWord, fc.shuffledSubarray([...'abcdefghijklmnopqrstuvwxyz']), (word, order) => {
        const rest = [...'abcdefghijklmnopqrstuvwxyz'].filter((l) => !order.includes(l));
        const all = [...order, ...rest];
        const asciiLetters = new Set(word.replace(/[^A-Za-z]/g, '').toLowerCase());
        let s = start(word);
        let left = false;
        all.forEach((l, i) => {
          const before = s;
          s = guess(s, l).state;
          if (before.phase === 'guessing' && s.phase !== 'guessing') {
            expect(left).toBe(false);
            left = true;
            const completes = asciiLetters.has(l) && [...asciiLetters].every((a) => s.guessed.includes(a));
            const sixth = !asciiLetters.has(l) && wrongCount(s) === MAX_WRONG;
            expect(completes || sixth).toBe(true);
          } else if (before.phase === 'guessing') {
            expect(s.phase).toBe('guessing');
          }
          expect(i + 1).toBeLessThanOrEqual(26);
        });
        expect(s.phase).not.toBe('guessing');
      }),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// P6 — Ghost stage
// ---------------------------------------------------------------------------

describe('P6: ghost stage', () => {
  it('equals the wrong count; a hit keeps it, a miss raises it by exactly 1', () => {
    fc.assert(
      fc.property(arbWord, arbGuesses, (word, guesses) => {
        const { steps } = feedGuesses(start(word), guesses);
        for (const { before, state } of steps) {
          expect(ghostStage(state)).toBe(wrongCount(state));
          expect(ghostStage(state)).toBeGreaterThanOrEqual(0);
          expect(ghostStage(state)).toBeLessThanOrEqual(6);
          if (state !== before && state.lastGuess !== null) {
            const delta = ghostStage(state) - ghostStage(before);
            expect(delta).toBe(state.lastGuess.hit ? 0 : 1);
          }
        }
      }),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// P7 — No practice effect
// ---------------------------------------------------------------------------

describe('P7: no practice effect', () => {
  // Compile-time check: the effect union has exactly these five types.
  // `drop` (mode-switch-now) only forgets a round; it records nothing.
  const allowedTypes = ['sfx', 'speakLetter', 'speakWord', 'timer', 'drop'] as const satisfies readonly MysteryEffect['type'][];
  const allowedSfx = ['found', 'spook', 'correct', 'reveal'] as const;

  const arbEvent: fc.Arbitrary<MysteryEvent> = fc.oneof(
    fc.record({ type: fc.constant('START' as const), entry: arbWord.map(entry), stepMs: fc.constantFrom(0, 120) }),
    fc.record({ type: fc.constant('GUESS' as const), letter: arbGuess }),
    fc.constant<MysteryEvent>({ type: 'REVEAL_STEP' }),
    fc.constant<MysteryEvent>({ type: 'HOLD_DONE' }),
    fc.constant<MysteryEvent>({ type: 'AUDIO_DONE' }),
    fc.constant<MysteryEvent>({ type: 'CANCEL' }),
  );

  it('every effect is sfx, speakLetter, speakWord, timer or drop', () => {
    fc.assert(
      fc.property(fc.array(arbEvent, { maxLength: 80 }), (events) => {
        let s = INITIAL_MYSTERY_STATE;
        for (const ev of events) {
          const r = mysteryReducer(s, ev);
          s = r.state;
          for (const e of r.effects) {
            expect(allowedTypes as readonly string[]).toContain(e.type);
            if (e.type === 'sfx') expect(allowedSfx as readonly string[]).toContain(e.name);
          }
        }
      }),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// P8 — Sounds follow the guess
// ---------------------------------------------------------------------------

describe('P8: sounds follow the guess', () => {
  it('gives exactly the effects of the table for every accepted guess', () => {
    fc.assert(
      fc.property(arbWord, arbGuesses, (word, guesses) => {
        const { steps } = feedGuesses(start(word), guesses);
        for (const { before, state, effects } of steps) {
          if (state === before) continue; // not accepted
          const last = state.lastGuess;
          expect(last).not.toBeNull();
          if (last === null) continue;
          expect(effects.some((e) => e.type === 'sfx' && (e.name as string) === 'key-click')).toBe(false);
          if (last.hit && state.phase === 'guessing') {
            expect(effects).toEqual([
              { type: 'sfx', name: 'found' },
              { type: 'speakLetter', letter: last.letter },
            ]);
          } else if (last.hit) {
            expect(state.phase).toBe('solved');
            expect(effects.filter((e) => e.type === 'speakLetter')).toHaveLength(0);
            expect(effects.filter((e) => e.type === 'speakWord')).toHaveLength(1);
            expect(effects.filter((e) => e.type === 'timer' && e.ms === HOLD_MS)).toHaveLength(1);
            expect(effects).toContainEqual({ type: 'sfx', name: 'correct' });
          } else if (state.phase === 'guessing') {
            expect(effects).toEqual([{ type: 'sfx', name: 'spook' }]);
          } else {
            expect(effects.filter((e) => e.type === 'speakLetter')).toHaveLength(0);
          }
        }
      }),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// P9 — Reveal
// ---------------------------------------------------------------------------

describe('P9: reveal', () => {
  /** A–E word, some hits (never all), then 6 misses. */
  const arbReveal = fc.tuple(arbAeWord, fc.nat(10)).map(([word, k]) => {
    const letters = wordLetters(word);
    const hits = letters.slice(0, k % letters.length);
    return { word, hits };
  });

  it('with stepMs > 0: one more cell per REVEAL_STEP, left to right, the word said once at the end', () => {
    fc.assert(
      fc.property(arbReveal, ({ word, hits }) => {
        let s = feedGuesses(start(word, 120), [...hits, ...MISSES]).state;
        expect(s.phase).toBe('reveal');
        const blanks = missingCells(s);
        expect(blanks.length).toBeGreaterThan(0);
        let spoken = 0;
        for (let i = 1; i <= blanks.length; i += 1) {
          const r = mysteryReducer(s, { type: 'REVEAL_STEP' });
          s = r.state;
          expect(s.shown).toBe(i);
          spoken += r.effects.filter((e) => e.type === 'speakWord').length;
          if (i < blanks.length) expect(spoken).toBe(0);
        }
        expect(spoken).toBe(1);
        expect(s.shown).toBe(blanks.length);
      }),
      { numRuns: 200 },
    );
  });

  it('with stepMs 0: everything is shown at once, with the word said in the same step', () => {
    fc.assert(
      fc.property(arbReveal, ({ word, hits }) => {
        const { state, steps } = feedGuesses(start(word, 0), [...hits, ...MISSES]);
        expect(state.phase).toBe('reveal');
        expect(state.shown).toBe(missingCells(state).length);
        const last = steps[steps.length - 1];
        expect(last?.effects.filter((e) => e.type === 'speakWord')).toHaveLength(1);
      }),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// P10 — Round end gate
// ---------------------------------------------------------------------------

describe('P10: round end gate', () => {
  const arbGate = fc.array(fc.constantFrom<'HOLD_DONE' | 'AUDIO_DONE'>('HOLD_DONE', 'AUDIO_DONE'), {
    minLength: 1,
    maxLength: 8,
  });
  const ended: MysteryState[] = [
    feedGuesses(start('a'), ['a']).state,
    toSixthMiss('cat', 0).state,
  ];

  it('goes idle exactly after both events arrived at least once', () => {
    fc.assert(
      fc.property(fc.constantFrom(...ended), arbGate, (from, events) => {
        let s = from;
        const seen = new Set<string>();
        for (const type of events) {
          seen.add(type);
          s = mysteryReducer(s, { type }).state;
          if (seen.size === 2) {
            expect(s).toEqual(INITIAL_MYSTERY_STATE);
          } else {
            expect(s.phase).toBe(from.phase);
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  it('end events in guessing, idle or an unfinished reveal change nothing', () => {
    const unfinished = toSixthMiss('cat').state;
    fc.assert(
      fc.property(
        fc.constantFrom(INITIAL_MYSTERY_STATE, start('cat'), unfinished),
        arbGate,
        (from, events) => {
          for (const type of events) {
            const r = mysteryReducer(from, { type });
            expect(r.state).toBe(from);
            expect(r.effects).toEqual([]);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// P11 — Invariants for any events
// ---------------------------------------------------------------------------

describe('P11: invariants for any events', () => {
  const arbAnyWord = fc.oneof(arbWord, fc.string({ maxLength: 8 }));
  const arbEvent: fc.Arbitrary<MysteryEvent> = fc.oneof(
    fc.record({ type: fc.constant('START' as const), entry: arbAnyWord.map(entry), stepMs: fc.constantFrom(0, 120, NaN, -1) }),
    fc.record({ type: fc.constant('GUESS' as const), letter: arbGuess }),
    fc.constant<MysteryEvent>({ type: 'REVEAL_STEP' }),
    fc.constant<MysteryEvent>({ type: 'HOLD_DONE' }),
    fc.constant<MysteryEvent>({ type: 'AUDIO_DONE' }),
  );

  it('holds after every step and never throws', () => {
    fc.assert(
      fc.property(fc.array(arbEvent, { maxLength: 100 }), (events) => {
        let s = INITIAL_MYSTERY_STATE;
        for (const ev of events) {
          s = mysteryReducer(s, ev).state;
          expect(new Set(s.guessed).size).toBe(s.guessed.length);
          for (const l of s.guessed) expect(l).toMatch(/^[a-z]$/);
          expect(s.phase === 'idle').toBe(s.target === null);
          if (s.phase === 'reveal') {
            expect(s.shown).toBeLessThanOrEqual(missingCells(s).length);
          } else {
            expect(s.shown).toBe(0);
          }
          if (s.holdDone || s.audioDone) {
            expect(s.phase === 'solved' || (s.phase === 'reveal' && s.shown === missingCells(s).length)).toBe(true);
          }
          if (s.target !== null) expect(hasGuessableLetter(s.target.word)).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('a started round with a word with no letter stays idle', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom("'", '-', '1', ' ', 'é', '\u212A'), { maxLength: 8 }).map((a) => a.join('')),
        (w) => {
          const r = mysteryReducer(INITIAL_MYSTERY_STATE, { type: 'START', entry: entry(w), stepMs: 120 });
          expect(r.state).toBe(INITIAL_MYSTERY_STATE);
        },
      ),
    );
  });
});

// ---------------------------------------------------------------------------
// CANCEL (mode-switch-now MS-3, MS-4, MS-5)
// ---------------------------------------------------------------------------

describe('CANCEL', () => {
  it('guessing: back to idle with only a drop effect, whatever was guessed', () => {
    const guessing = feedGuesses(start('horse'), ['h', 'q']).state;
    expect(guessing.phase).toBe('guessing');
    const r = mysteryReducer(guessing, { type: 'CANCEL' });
    expect(r.state).toBe(INITIAL_MYSTERY_STATE);
    expect(r.effects).toEqual([{ type: 'drop' }]);
  });

  it('guessing with nothing guessed: the same', () => {
    const r = mysteryReducer(start('cat'), { type: 'CANCEL' });
    expect(r.state).toBe(INITIAL_MYSTERY_STATE);
    expect(r.effects).toEqual([{ type: 'drop' }]);
  });

  it('idle: no change, no effects', () => {
    const r = mysteryReducer(INITIAL_MYSTERY_STATE, { type: 'CANCEL' });
    expect(r.state).toBe(INITIAL_MYSTERY_STATE);
    expect(r.effects).toEqual([]);
  });

  it('solved: the outcome finishes, no change', () => {
    const solved = feedGuesses(start('cat'), ['c', 'a', 't']).state;
    expect(solved.phase).toBe('solved');
    const r = mysteryReducer(solved, { type: 'CANCEL' });
    expect(r.state).toBe(solved);
    expect(r.effects).toEqual([]);
  });

  it('reveal, before and after the last cell: no change', () => {
    const reveal = toSixthMiss('cat').state;
    expect(reveal.phase).toBe('reveal');
    expect(mysteryReducer(reveal, { type: 'CANCEL' }).state).toBe(reveal);
    const done = toSixthMiss('cat', 0).state;
    expect(done.phase).toBe('reveal');
    expect(mysteryReducer(done, { type: 'CANCEL' }).state).toBe(done);
    expect(mysteryReducer(done, { type: 'CANCEL' }).effects).toEqual([]);
  });

  it('a cancelled round can be started again, and a late gate event does nothing', () => {
    const cancelled = mysteryReducer(start('cat'), { type: 'CANCEL' }).state;
    expect(mysteryReducer(cancelled, { type: 'HOLD_DONE' }).state).toBe(cancelled);
    expect(mysteryReducer(cancelled, { type: 'AUDIO_DONE' }).state).toBe(cancelled);
    expect(mysteryReducer(cancelled, { type: 'GUESS', letter: 'c' }).state).toBe(cancelled);
    const again = mysteryReducer(cancelled, { type: 'START', entry: entry('dog'), stepMs: 120 });
    expect(again.state.phase).toBe('guessing');
  });

  it('property: CANCEL ends exactly the guessing rounds, and never speaks or times anything', () => {
    fc.assert(
      fc.property(arbWord, arbGuesses, (word, guesses) => {
        const { state } = feedGuesses(start(word), guesses);
        const r = mysteryReducer(state, { type: 'CANCEL' });
        if (state.phase === 'guessing') {
          expect(r.state.phase).toBe('idle');
          expect(r.effects).toEqual([{ type: 'drop' }]);
        } else {
          expect(r.state).toBe(state);
          expect(r.effects).toEqual([]);
        }
      }),
      { numRuns: 200 },
    );
  });
});
