/**
 * mystery-text.test.ts — Tests for the LCD view and announcements
 * (properties P14, P15, P16 of the mystery-word design).
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { INITIAL_MYSTERY_STATE, MAX_WRONG, ghostStage, mysteryReducer, wordLetters, wrongCount } from './mystery.js';
import type { MysteryEvent, MysteryState } from './mystery.js';
import { TEXT_FIND, TEXT_REVEAL, TEXT_SOLVED, viewOf } from './mystery-text.js';
import type { MysteryView } from './mystery-text.js';
import { BUILT_IN_PACKS } from '../packs/built-in.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function start(word: string, stepMs = 120): MysteryState {
  return mysteryReducer(INITIAL_MYSTERY_STATE, { type: 'START', entry: { word }, stepMs }).state;
}

function guesses(state: MysteryState, letters: readonly string[]): MysteryState {
  let s = state;
  for (const l of letters) s = mysteryReducer(s, { type: 'GUESS', letter: l }).state;
  return s;
}

const FORBIDDEN = /\b(lost|lose|loses|losing|loser|game over|dead|die|dies|died|dying|hang|hangs|hanged|hanging|gallows)\b/i;

function textsOf(v: MysteryView): string[] {
  return [v.message, v.wrongLine, v.leftLine, v.announcement, ...v.cells.map((c) => c.char)];
}

// ---------------------------------------------------------------------------
// Unit tests: every row of both tables
// ---------------------------------------------------------------------------

describe('viewOf — idle', () => {
  it('is empty', () => {
    const v = viewOf(INITIAL_MYSTERY_STATE);
    expect(v.message).toBe('');
    expect(v.cells).toEqual([]);
    expect(v.wrongLine).toBe('');
    expect(v.leftLine).toBe('');
    expect(v.announcement).toBe('');
    expect(v.ghostStage).toBe(0);
    expect(v.ghostMood).toBe('sleepy');
  });
});

describe('viewOf — guessing', () => {
  it('start of a round: find message, blanks, six tries', () => {
    const v = viewOf(start('cats'));
    expect(v.message).toBe(TEXT_FIND);
    expect(v.message).toBe('FIND THE WORD!');
    expect(v.cells.map((c) => c.kind)).toEqual(['blank', 'blank', 'blank', 'blank']);
    expect(v.wrongLine).toBe('');
    expect(v.leftLine).toBe('TRIES LEFT: 6');
    expect(v.announcement).toBe('New word. 4 letters: blank, blank, blank, blank. 6 tries left.');
    expect(v.ghostStage).toBe(0);
    expect(v.ghostMood).toBe('sleepy');
  });

  it('a hit: yes message, letter in every place, list unchanged', () => {
    const v = viewOf(guesses(start('cat'), ['a']));
    expect(v.message).toBe('YES! A IS IN IT');
    expect(v.cells.map((c) => c.char)).toEqual(['', 'A', '']);
    expect(v.wrongLine).toBe('');
    expect(v.leftLine).toBe('TRIES LEFT: 6');
    expect(v.announcement).toBe('Yes! A is in the word: blank, A, blank. 6 tries left.');
  });

  it('a miss: no message, the list in guess order, tries down', () => {
    const v = viewOf(guesses(start('cat'), ['c', 'b', 'q']));
    expect(v.message).toBe('NO Q. TRY ANOTHER!');
    expect(v.wrongLine).toBe('NOT IN IT: B Q');
    expect(v.leftLine).toBe('TRIES LEFT: 4');
    expect(v.announcement).toBe('No Q. C, blank, blank. Not in the word: B, Q. 4 tries left.');
    expect(v.ghostStage).toBe(2);
  });

  it('one try left reads "1 try left"', () => {
    const v = viewOf(guesses(start('cat'), ['q', 'x', 'z', 'w', 'v']));
    expect(v.leftLine).toBe('TRIES LEFT: 1');
    expect(v.announcement).toContain('1 try left.');
    expect(v.announcement).not.toContain('1 tries');
    expect(v.ghostStage).toBe(5);
    expect(v.ghostMood).toBe('boo');
  });

  it('a word with an apostrophe and a hyphen: fixed cells from the start', () => {
    const v = viewOf(start("it's-a"));
    expect(v.cells.map((c) => c.kind)).toEqual(['blank', 'blank', 'fixed', 'blank', 'fixed', 'blank']);
    expect(v.cells.map((c) => c.char)).toEqual(['', '', "'", '', '-', '']);
    expect(v.announcement).toBe(
      'New word. 4 letters: blank, blank, apostrophe, blank, hyphen, blank. 6 tries left.',
    );
  });

  it('one letter reads "1 letter"', () => {
    expect(viewOf(start("a'")).announcement).toContain('1 letter:');
  });

  it('a 20-letter word gives 20 cells', () => {
    const v = viewOf(start('abcdefghijklmnopqrst'));
    expect(v.cells).toHaveLength(20);
  });

  it('the ghost mood follows the stage', () => {
    const moods = [0, 1, 2, 3, 4, 5].map((n) => viewOf(guesses(start('cat'), ['q', 'x', 'z', 'w', 'v'].slice(0, n))).ghostMood);
    expect(moods).toEqual(['sleepy', 'sleepy', 'sleepy', 'curious', 'curious', 'boo']);
  });
});

describe('viewOf — solved', () => {
  it('cheers with the whole word', () => {
    const v = viewOf(guesses(start('cat'), ['c', 'a', 't']));
    expect(v.message).toBe(TEXT_SOLVED);
    expect(v.message).toBe('YOU FOUND IT!');
    expect(v.cells.map((c) => c.char)).toEqual(['C', 'A', 'T']);
    expect(v.cells.every((c) => c.kind === 'found')).toBe(true);
    expect(v.wrongLine).toBe('');
    expect(v.leftLine).toBe('');
    expect(v.announcement).toBe('You found it! The word is cat.');
    expect(v.ghostMood).toBe('cheer');
  });

  it('keeps the stage equal to the wrong count', () => {
    const s = guesses(start('cat'), ['q', 'x', 'c', 'a', 't']);
    expect(viewOf(s).ghostStage).toBe(2);
  });
});

describe('viewOf — reveal', () => {
  const sixth = guesses(start('apple'), ['q', 'x', 'z', 'w', 'v', 'j']);

  it('says the word was; no cell is shown yet', () => {
    const v = viewOf(sixth);
    expect(v.message).toBe(TEXT_REVEAL);
    expect(v.message).toBe('THE WORD WAS');
    expect(v.cells.every((c) => c.kind === 'blank')).toBe(true);
    expect(v.wrongLine).toBe('');
    expect(v.leftLine).toBe('');
    expect(v.ghostStage).toBe(MAX_WRONG);
    expect(v.ghostMood).toBe('boo');
    expect(v.announcement).toBe('The word was apple. Missing letters: A, P, L, E.');
  });

  it('shows the first cells as "shown" and the rest as blanks, left to right', () => {
    let s = sixth;
    s = mysteryReducer(s, { type: 'REVEAL_STEP' }).state;
    s = mysteryReducer(s, { type: 'REVEAL_STEP' }).state;
    const v = viewOf(s);
    expect(v.cells.map((c) => c.kind)).toEqual(['shown', 'shown', 'blank', 'blank', 'blank']);
    expect(v.cells.map((c) => c.char)).toEqual(['A', 'P', '', '', '']);
  });

  it('the announcement does not change with `shown`', () => {
    let s = sixth;
    const first = viewOf(s).announcement;
    for (let i = 0; i < 5; i += 1) {
      s = mysteryReducer(s, { type: 'REVEAL_STEP' }).state;
      expect(viewOf(s).announcement).toBe(first);
    }
  });

  it('a cell found earlier stays "found", not "shown"', () => {
    const s = guesses(start('cat'), ['a', 'q', 'x', 'z', 'w', 'v', 'j']);
    const v = viewOf(mysteryReducer(s, { type: 'REVEAL_STEP' }).state);
    expect(v.cells.map((c) => c.kind)).toEqual(['shown', 'found', 'blank']);
  });
});

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

const asciiLetters = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'];
const arbWord: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...asciiLetters, "'", '-', '\u212A', 'é'), { minLength: 1, maxLength: 20 })
  .map((a) => a.join(''))
  .filter((w) => /[A-Za-z]/.test(w) && !FORBIDDEN.test(w));

const arbGuess = fc.constantFrom(...asciiLetters, '1', '', '\u212A');

const arbEvent: fc.Arbitrary<MysteryEvent> = fc.oneof(
  fc.record({ type: fc.constant('GUESS' as const), letter: arbGuess }),
  fc.constant<MysteryEvent>({ type: 'REVEAL_STEP' }),
  fc.constant<MysteryEvent>({ type: 'HOLD_DONE' }),
  fc.constant<MysteryEvent>({ type: 'AUDIO_DONE' }),
);

/**
 * Event sequences for the properties. Half the time the sequence ends by playing
 * the round to its end (guess a to z, step the reveal, hold done, audio done),
 * so the idle state after a finished round is reached on every run.
 */
const FINISH: readonly MysteryEvent[] = [
  ...[...'abcdefghijklmnopqrstuvwxyz'].map((letter): MysteryEvent => ({ type: 'GUESS', letter })),
  ...Array.from({ length: 25 }, (): MysteryEvent => ({ type: 'REVEAL_STEP' })),
  { type: 'HOLD_DONE' },
  { type: 'AUDIO_DONE' },
];

function arbEvents(maxLength: number): fc.Arbitrary<MysteryEvent[]> {
  const random = fc.array(arbEvent, { maxLength });
  return fc.oneof(random, random.map((events) => [...events, ...FINISH]));
}

/** Every state a round can be in, reached by a random event sequence. */
function reachable(word: string, events: readonly MysteryEvent[], stepMs: number): MysteryState[] {
  let s = start(word, stepMs);
  const out = [s];
  for (const ev of events) {
    s = mysteryReducer(s, ev).state;
    out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------------------
// P14 — Wording
// ---------------------------------------------------------------------------

describe('P14: wording', () => {
  it('no text of any reachable state matches the forbidden words', () => {
    fc.assert(
      fc.property(arbWord, arbEvents(60), fc.constantFrom(0, 120), (word, events, stepMs) => {
        for (const s of reachable(word, events, stepMs)) {
          for (const t of textsOf(viewOf(s))) expect(t).not.toMatch(FORBIDDEN);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('the fixed texts and the component labels do not match', () => {
    const fixed = [
      TEXT_FIND,
      TEXT_SOLVED,
      TEXT_REVEAL,
      'Hear it',
      'Hear the word (Space)',
      'Mystery',
      'Mystery mode: guess the letters of a hidden word',
      ...asciiLetters.flatMap((l) => [`letter ${l.toUpperCase()}`, `letter ${l.toUpperCase()}, in the word`, `letter ${l.toUpperCase()}, not in the word`]),
    ];
    for (const t of fixed) expect(t).not.toMatch(FORBIDDEN);
  });

  it('the words of the built-in packs pass through every state without a match', () => {
    const matches: string[] = [];
    for (const pack of BUILT_IN_PACKS) {
      for (const { word } of pack.words) {
        if (FORBIDDEN.test(word)) matches.push(word);
        const states = [
          start(word),
          guesses(start(word), wordLetters(word)),
          guesses(start(word), ['q', 'x', 'z', 'w', 'v', 'j']),
        ];
        for (const s of states) {
          for (const t of textsOf(viewOf(s))) {
            if (FORBIDDEN.test(t)) matches.push(`${word}: ${t}`);
          }
        }
      }
    }
    // A built-in word that matches is reported to the human, not changed.
    expect(matches).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// P15 — Blank is "blank"
// ---------------------------------------------------------------------------

describe('P15: blank is "blank"', () => {
  it('the announcement has no underscore; blanks, hyphens and apostrophes are named', () => {
    fc.assert(
      fc.property(arbWord, arbEvents(40), (word, events) => {
        for (const s of reachable(word, events, 120)) {
          const v = viewOf(s);
          expect(v.announcement).not.toContain('_');
          if (s.phase !== 'guessing') continue;
          // The mask part is the text between the first ": " or the sentence start and the next ". ".
          const blanks = v.cells.filter((c) => c.kind === 'blank').length;
          const named = (v.announcement.match(/\bblank\b/g) ?? []).length;
          expect(named).toBe(blanks);
          const hyphens = v.cells.filter((c) => c.char === '-').length;
          const apostrophes = v.cells.filter((c) => c.char === "'").length;
          expect((v.announcement.match(/\bhyphen\b/g) ?? []).length).toBe(hyphens);
          expect((v.announcement.match(/\bapostrophe\b/g) ?? []).length).toBe(apostrophes);
        }
      }),
      { numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// P16 — Text follows the state
// ---------------------------------------------------------------------------

describe('P16: text follows the state', () => {
  it('cell kinds add up to the number of cells; the view is a function of the state', () => {
    fc.assert(
      fc.property(arbWord, arbEvents(60), fc.constantFrom(0, 120), (word, events, stepMs) => {
        const cellCount = Array.from(word).length;
        for (const s of reachable(word, events, stepMs)) {
          const v = viewOf(s);
          if (s.phase === 'idle') {
            // Idle has no cells by design (the round ended and was cleared).
            expect(v.cells).toHaveLength(0);
          } else {
            const count = (k: string): number => v.cells.filter((c) => c.kind === k).length;
            expect(count('found') + count('fixed') + count('blank') + count('shown')).toBe(cellCount);
            expect(v.cells).toHaveLength(cellCount);
          }
          expect(viewOf({ ...s })).toEqual(v);
          expect(v.ghostStage).toBe(ghostStage(s));
          expect(v.ghostStage).toBe(wrongCount(s));
        }
      }),
      { numRuns: 300 },
    );
  });

  it('a round played to its end finishes idle with an empty view', () => {
    fc.assert(
      fc.property(arbWord, fc.constantFrom(0, 120), (word, stepMs) => {
        const states = reachable(word, FINISH, stepMs);
        const last = states[states.length - 1] as MysteryState;
        expect(last.phase).toBe('idle');
        expect(viewOf(last).cells).toHaveLength(0);
      }),
      { numRuns: 100 },
    );
  });

  it('a repeated guess gives the same announcement as before', () => {
    fc.assert(
      fc.property(arbWord, fc.array(arbGuess, { maxLength: 20 }), (word, letters) => {
        let s = start(word);
        for (const l of letters) {
          const before = viewOf(s).announcement;
          const after = mysteryReducer(s, { type: 'GUESS', letter: l }).state;
          if (after === s) expect(viewOf(after).announcement).toBe(before);
          s = after;
        }
        // Guess everything guessed again: nothing is announced anew.
        const snapshot = viewOf(s).announcement;
        for (const l of s.guessed) {
          s = mysteryReducer(s, { type: 'GUESS', letter: l.toUpperCase() }).state;
          expect(viewOf(s).announcement).toBe(snapshot);
        }
      }),
      { numRuns: 200 },
    );
  });
});
