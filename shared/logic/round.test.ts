/**
 * round.test.ts — Unit and property-based tests for roundReducer.
 *
 * Example tests cover every transition path.
 * Property tests (P1–P6) verify invariants over arbitrary event sequences.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { roundReducer, INITIAL_ROUND_STATE } from './round.js';
import type { RoundEvent, RoundEffect } from './round.js';
import type { RoundState, WordEntry } from '../types/index.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const entry: WordEntry = { word: 'cat', audioUrl: '/audio/words/cat.mp3' };
const entryAlt: WordEntry = { word: 'color', alternatives: ['colour'] };

/** Drive a sequence of events from the initial state, returning final state + all effects. */
function runEvents(
  events: RoundEvent[],
  initial: RoundState = INITIAL_ROUND_STATE,
): { state: RoundState; allEffects: RoundEffect[] } {
  let state = initial;
  const allEffects: RoundEffect[] = [];
  for (const ev of events) {
    const r = roundReducer(state, ev);
    state = r.state;
    allEffects.push(...r.effects);
  }
  return { state, allEffects };
}

/** Type a word one letter at a time. */
function typeWord(word: string): RoundEvent[] {
  return word.split('').map((letter) => ({ type: 'LETTER', letter } as RoundEvent));
}

/** Reach the typing phase from idle. */
function toTyping(e: WordEntry = entry, mode: 'spell' | 'say-it' = 'spell'): RoundState {
  const { state: s1 } = roundReducer(INITIAL_ROUND_STATE, { type: 'START', entry: e, mode });
  const { state: s2 } = roundReducer(s1, { type: 'AUDIO_DONE' });
  return s2;
}

// ---------------------------------------------------------------------------
// Example tests — START / AUDIO_DONE
// ---------------------------------------------------------------------------

describe('START', () => {
  it('transitions idle → listening', () => {
    const { state, effects } = roundReducer(INITIAL_ROUND_STATE, {
      type: 'START',
      entry,
      mode: 'spell',
    });
    expect(state.phase).toBe('listening');
    expect(state.target).toEqual(entry);
    expect(state.misses).toBe(0);
    expect(state.attempt).toBe('');
  });

  it('emits speakWord in spell mode (REQ-7.1)', () => {
    const { effects } = roundReducer(INITIAL_ROUND_STATE, {
      type: 'START',
      entry,
      mode: 'spell',
    });
    expect(effects).toContainEqual({ type: 'speakWord', word: 'cat' });
  });

  it('emits spellLetters in say-it mode (REQ-8.1)', () => {
    const { effects } = roundReducer(INITIAL_ROUND_STATE, {
      type: 'START',
      entry,
      mode: 'say-it',
    });
    expect(effects).toContainEqual({ type: 'spellLetters', word: 'cat' });
  });

  it('applies pendingMode and clears it', () => {
    // Set a pending mode mid-round, then START should pick it up.
    const typing = toTyping(entry, 'spell');
    const { state: withPending } = roundReducer(typing, { type: 'SET_MODE', mode: 'say-it' });
    expect(withPending.pendingMode).toBe('say-it');

    const { state: started, effects } = roundReducer(withPending, {
      type: 'START',
      entry,
      mode: 'spell',
    });
    expect(started.mode).toBe('say-it');
    expect(started.pendingMode).toBeNull();
    expect(effects).toContainEqual({ type: 'spellLetters', word: 'cat' });
  });
});

describe('AUDIO_DONE', () => {
  it('transitions listening → typing', () => {
    const { state: listening } = roundReducer(INITIAL_ROUND_STATE, {
      type: 'START',
      entry,
      mode: 'spell',
    });
    const { state: typing } = roundReducer(listening, { type: 'AUDIO_DONE' });
    expect(typing.phase).toBe('typing');
  });

  it('is ignored outside listening phase', () => {
    const { state } = roundReducer(INITIAL_ROUND_STATE, { type: 'AUDIO_DONE' });
    expect(state.phase).toBe('idle');
  });
});

// ---------------------------------------------------------------------------
// Example tests — LETTER / BACKSPACE
// ---------------------------------------------------------------------------

describe('LETTER', () => {
  it('appends lowercase letter and emits key-click', () => {
    const typing = toTyping();
    const { state, effects } = roundReducer(typing, { type: 'LETTER', letter: 'C' });
    expect(state.attempt).toBe('c');
    expect(effects).toContainEqual({ type: 'sfx', name: 'key-click' });
  });

  it('ignores non-letter characters', () => {
    const typing = toTyping();
    const { state, effects } = roundReducer(typing, { type: 'LETTER', letter: '3' });
    expect(state.attempt).toBe('');
    expect(effects).toHaveLength(0);
  });

  it('enforces 20-character maximum', () => {
    let s = toTyping();
    for (let i = 0; i < 20; i++) {
      ({ state: s } = roundReducer(s, { type: 'LETTER', letter: 'a' }));
    }
    expect(s.attempt).toHaveLength(20);
    const { state: capped, effects } = roundReducer(s, { type: 'LETTER', letter: 'a' });
    expect(capped.attempt).toHaveLength(20);
    expect(effects).toHaveLength(0);
  });

  it('is ignored outside typing phase', () => {
    const { state } = roundReducer(INITIAL_ROUND_STATE, { type: 'LETTER', letter: 'a' });
    expect(state.phase).toBe('idle');
    expect(state.attempt).toBe('');
  });
});

describe('BACKSPACE', () => {
  it('removes last letter', () => {
    const typing = toTyping();
    const { state: withA } = roundReducer(typing, { type: 'LETTER', letter: 'a' });
    const { state, effects } = roundReducer(withA, { type: 'BACKSPACE' });
    expect(state.attempt).toBe('');
    expect(effects).toContainEqual({ type: 'sfx', name: 'key-click' });
  });

  it('REQ-2.6: BACKSPACE on empty returns same state, no effects', () => {
    const typing = toTyping();
    expect(typing.attempt).toBe('');
    const { state, effects } = roundReducer(typing, { type: 'BACKSPACE' });
    expect(state).toBe(typing); // reference equality — reducer returned the same object
    expect(effects).toHaveLength(0);
  });

  it('is ignored outside typing phase', () => {
    const { state } = roundReducer(INITIAL_ROUND_STATE, { type: 'BACKSPACE' });
    expect(state.phase).toBe('idle');
  });
});

// ---------------------------------------------------------------------------
// Example tests — SUBMIT: correct path
// ---------------------------------------------------------------------------

describe('SUBMIT — correct', () => {
  it('transitions to feedback-correct, clears attempt', () => {
    const s0 = toTyping();
    const { state: typed } = runEvents(typeWord('cat'), s0);
    const { state, effects } = roundReducer(typed, { type: 'SUBMIT' });
    expect(state.phase).toBe('feedback-correct');
    expect(state.attempt).toBe('');
  });

  it('emits correct sfx, srs correct, timer 2000→FEEDBACK_DONE', () => {
    const s0 = toTyping();
    const { state: typed } = runEvents(typeWord('cat'), s0);
    const { effects } = roundReducer(typed, { type: 'SUBMIT' });
    expect(effects).toContainEqual({ type: 'sfx', name: 'correct' });
    expect(effects).toContainEqual({ type: 'srs', word: 'cat', outcome: 'correct' });
    expect(effects).toContainEqual({
      type: 'timer',
      ms: 2000,
      event: { type: 'FEEDBACK_DONE' },
    });
  });

  it('FEEDBACK_DONE transitions feedback-correct → idle', () => {
    const s0 = toTyping();
    const { state: typed } = runEvents(typeWord('cat'), s0);
    const { state: fc } = roundReducer(typed, { type: 'SUBMIT' });
    const { state: idle } = roundReducer(fc, { type: 'FEEDBACK_DONE' });
    expect(idle.phase).toBe('idle');
    expect(idle.target).toBeNull();
  });

  it('accepts alternative spelling', () => {
    const s0 = toTyping(entryAlt);
    const { state: typed } = runEvents(typeWord('colour'), s0);
    const { state } = roundReducer(typed, { type: 'SUBMIT' });
    expect(state.phase).toBe('feedback-correct');
  });
});

// ---------------------------------------------------------------------------
// Example tests — SUBMIT: first-miss path
// ---------------------------------------------------------------------------

describe('SUBMIT — first miss', () => {
  it('transitions to feedback-miss, increments misses', () => {
    const s0 = toTyping();
    const { state: typed } = runEvents(typeWord('xyz'), s0);
    const { state } = roundReducer(typed, { type: 'SUBMIT' });
    expect(state.phase).toBe('feedback-miss');
    expect(state.misses).toBe(1);
    expect(state.attempt).toBe('');
  });

  it('emits miss sfx and timer 200→FEEDBACK_DONE', () => {
    const s0 = toTyping();
    const { state: typed } = runEvents(typeWord('xyz'), s0);
    const { effects } = roundReducer(typed, { type: 'SUBMIT' });
    expect(effects).toContainEqual({ type: 'sfx', name: 'miss' });
    expect(effects).toContainEqual({
      type: 'timer',
      ms: 200,
      event: { type: 'FEEDBACK_DONE' },
    });
  });

  it('FEEDBACK_DONE after first miss returns to typing with misses=1', () => {
    const s0 = toTyping();
    const { state: typed } = runEvents(typeWord('xyz'), s0);
    const { state: fm } = roundReducer(typed, { type: 'SUBMIT' });
    const { state: typing } = roundReducer(fm, { type: 'FEEDBACK_DONE' });
    expect(typing.phase).toBe('typing');
    expect(typing.misses).toBe(1);
    expect(typing.attempt).toBe('');
  });
});

// ---------------------------------------------------------------------------
// Example tests — SUBMIT: two-miss reveal path (REQ-4.5)
// ---------------------------------------------------------------------------

describe('SUBMIT — second miss (reveal)', () => {
  function reachReveal(): { state: RoundState; effects: RoundEffect[] } {
    const s0 = toTyping();
    // First miss
    const { state: fm } = runEvents(
      [...typeWord('xyz'), { type: 'SUBMIT' }, { type: 'FEEDBACK_DONE' }],
      s0,
    );
    // Second miss
    const { state: typed2 } = runEvents(typeWord('abc'), fm);
    return roundReducer(typed2, { type: 'SUBMIT' });
  }

  it('transitions to reveal, misses=2', () => {
    const { state } = reachReveal();
    expect(state.phase).toBe('reveal');
    expect(state.misses).toBe(2);
  });

  it('emits reveal sfx, srs missed, timer 2000→REVEAL_DONE (REQ-4.5)', () => {
    const { effects } = reachReveal();
    expect(effects).toContainEqual({ type: 'sfx', name: 'reveal' });
    expect(effects).toContainEqual({ type: 'srs', word: 'cat', outcome: 'missed' });
    expect(effects).toContainEqual({
      type: 'timer',
      ms: 2000,
      event: { type: 'REVEAL_DONE' },
    });
  });

  it('REVEAL_DONE transitions reveal → idle', () => {
    const { state: reveal } = reachReveal();
    const { state: idle } = roundReducer(reveal, { type: 'REVEAL_DONE' });
    expect(idle.phase).toBe('idle');
    expect(idle.target).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Example tests — SET_MODE (REQ-9.2)
// ---------------------------------------------------------------------------

describe('SET_MODE', () => {
  it('applies immediately in idle', () => {
    const { state } = roundReducer(INITIAL_ROUND_STATE, { type: 'SET_MODE', mode: 'say-it' });
    expect(state.mode).toBe('say-it');
    expect(state.pendingMode).toBeNull();
  });

  it('queues as pendingMode mid-round, does not change current mode', () => {
    const typing = toTyping(entry, 'spell');
    const { state } = roundReducer(typing, { type: 'SET_MODE', mode: 'say-it' });
    expect(state.mode).toBe('spell'); // unchanged
    expect(state.pendingMode).toBe('say-it');
  });
});

// ---------------------------------------------------------------------------
// fast-check arbitraries
// ---------------------------------------------------------------------------

/** Arbitrary letter (a-z). */
const arbLetter = fc.string({ minLength: 1, maxLength: 1 }).filter((s) => /^[a-z]$/.test(s));

/** Arbitrary RoundEvent that can be sent after a START (excludes START itself). */
const arbMidRoundEvent: fc.Arbitrary<RoundEvent> = fc.oneof(
  fc.constant({ type: 'AUDIO_DONE' } as RoundEvent),
  arbLetter.map((l) => ({ type: 'LETTER', letter: l } as RoundEvent)),
  fc.constant({ type: 'BACKSPACE' } as RoundEvent),
  fc.constant({ type: 'SUBMIT' } as RoundEvent),
  fc.constant({ type: 'FEEDBACK_DONE' } as RoundEvent),
  fc.constant({ type: 'REVEAL_DONE' } as RoundEvent),
  fc.oneof(
    fc.constant({ type: 'SET_MODE', mode: 'spell' } as RoundEvent),
    fc.constant({ type: 'SET_MODE', mode: 'say-it' } as RoundEvent),
  ),
);

/** Run events from a fresh round START; return intermediate snapshots. */
function runFromStart(
  events: RoundEvent[],
): { states: RoundState[]; allEffects: RoundEffect[] } {
  let state = INITIAL_ROUND_STATE;
  const states: RoundState[] = [];
  const allEffects: RoundEffect[] = [];
  const start: RoundEvent = { type: 'START', entry, mode: 'spell' };
  const { state: s0, effects: e0 } = roundReducer(state, start);
  state = s0;
  allEffects.push(...e0);
  states.push(state);
  for (const ev of events) {
    const r = roundReducer(state, ev);
    state = r.state;
    allEffects.push(...r.effects);
    states.push(state);
  }
  return { states, allEffects };
}

// ---------------------------------------------------------------------------
// P1 — misses never exceed 2 and never decrease within a round
// ---------------------------------------------------------------------------

describe('P1: misses never exceed 2 and never decrease within a round', () => {
  it('property', () => {
    fc.assert(
      fc.property(fc.array(arbMidRoundEvent, { maxLength: 40 }), (events) => {
        const { states } = runFromStart(events);
        // Extract misses values from within-round states only (phase != idle or just started)
        let prevMisses: number | null = null;
        for (const s of states) {
          expect(s.misses).toBeGreaterThanOrEqual(0);
          expect(s.misses).toBeLessThanOrEqual(2);
          if (prevMisses !== null && s.phase !== 'idle') {
            // misses must not decrease within a round
            expect(s.misses).toBeGreaterThanOrEqual(prevMisses);
          }
          if (s.phase === 'idle') {
            // reset our tracking when round ends
            prevMisses = null;
          } else {
            prevMisses = s.misses;
          }
        }
      }),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// P2 — after correct/reveal, input events change nothing until next START
// ---------------------------------------------------------------------------

describe('P2: after feedback-correct or reveal, LETTER/BACKSPACE/SUBMIT change nothing', () => {
  const inputEvents: RoundEvent[] = [
    { type: 'LETTER', letter: 'a' },
    { type: 'BACKSPACE' },
    { type: 'SUBMIT' },
  ];

  function reachFeedbackCorrect(): RoundState {
    const typing = toTyping();
    const { state: typed } = runEvents(typeWord('cat'), typing);
    const { state } = roundReducer(typed, { type: 'SUBMIT' });
    return state;
  }

  function reachRevealState(): RoundState {
    const s0 = toTyping();
    const { state: fm } = runEvents(
      [...typeWord('xyz'), { type: 'SUBMIT' }, { type: 'FEEDBACK_DONE' }],
      s0,
    );
    const { state: typed2 } = runEvents(typeWord('abc'), fm);
    const { state } = roundReducer(typed2, { type: 'SUBMIT' });
    return state;
  }

  it('property: input events are no-ops in feedback-correct', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...inputEvents),
        (ev) => {
          const terminal = reachFeedbackCorrect();
          const { state: after, effects } = roundReducer(terminal, ev);
          expect(after.phase).toBe('feedback-correct');
          expect(effects).toHaveLength(0);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('property: input events are no-ops in reveal', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...inputEvents),
        (ev) => {
          const terminal = reachRevealState();
          const { state: after, effects } = roundReducer(terminal, ev);
          expect(after.phase).toBe('reveal');
          expect(effects).toHaveLength(0);
        },
      ),
      { numRuns: 50 },
    );
  });
});

// ---------------------------------------------------------------------------
// P3 — attempt always matches /^[a-z]{0,20}$/
// ---------------------------------------------------------------------------

describe('P3: attempt always matches /^[a-z]{0,20}$/', () => {
  it('property', () => {
    fc.assert(
      fc.property(fc.array(arbMidRoundEvent, { maxLength: 60 }), (events) => {
        const { states } = runFromStart(events);
        for (const s of states) {
          expect(s.attempt).toMatch(/^[a-z]{0,20}$/);
        }
      }),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// P4 — every finished round emits exactly one srs effect
// ---------------------------------------------------------------------------

describe('P4: every finished round emits exactly one srs effect', () => {
  it('correct path emits exactly one srs effect', () => {
    const s0 = toTyping();
    const { state: typed } = runEvents(typeWord('cat'), s0);
    const { effects } = roundReducer(typed, { type: 'SUBMIT' });
    const srsEffects = effects.filter((e) => e.type === 'srs');
    expect(srsEffects).toHaveLength(1);
  });

  it('two-miss path emits exactly one srs effect', () => {
    const s0 = toTyping();
    const { state: fm } = runEvents(
      [...typeWord('xyz'), { type: 'SUBMIT' }, { type: 'FEEDBACK_DONE' }],
      s0,
    );
    const { state: typed2 } = runEvents(typeWord('abc'), fm);
    const { effects } = roundReducer(typed2, { type: 'SUBMIT' });
    const srsEffects = effects.filter((e) => e.type === 'srs');
    expect(srsEffects).toHaveLength(1);
  });

  it('property: no srs effect before terminal submission', () => {
    fc.assert(
      fc.property(fc.array(arbMidRoundEvent, { maxLength: 30 }), (events) => {
        // Only SUBMIT during typing can emit srs; we check total srs <= 1 for a sequence
        // that includes at most one terminal SUBMIT (correct or second miss).
        const { allEffects } = runFromStart(events);
        const srsCount = allEffects.filter((e) => e.type === 'srs').length;
        // At most one srs per round sequence (a second round would need another START)
        expect(srsCount).toBeLessThanOrEqual(1);
      }),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// P5 — SET_MODE during a round never changes the current round mode
// ---------------------------------------------------------------------------

describe('P5: SET_MODE during a round never changes the current round mode', () => {
  it('property', () => {
    fc.assert(
      fc.property(
        fc.array(arbMidRoundEvent, { maxLength: 10 }),
        fc.oneof(
          fc.constant({ type: 'SET_MODE', mode: 'spell' } as RoundEvent),
          fc.constant({ type: 'SET_MODE', mode: 'say-it' } as RoundEvent),
        ),
        fc.array(arbMidRoundEvent, { maxLength: 10 }),
        (before, setMode, after) => {
          // Start a round in spell mode.
          const { state: s1 } = roundReducer(INITIAL_ROUND_STATE, {
            type: 'START',
            entry,
            mode: 'spell',
          });
          const { state: s2 } = roundReducer(s1, { type: 'AUDIO_DONE' });
          // Run some events before SET_MODE.
          const { state: sBefore } = runEvents(before, s2);
          if (sBefore.phase === 'idle') return; // round already ended — skip
          const modeBeforeSet = sBefore.mode;
          // Apply SET_MODE.
          const { state: sAfterSet } = roundReducer(sBefore, setMode);
          expect(sAfterSet.mode).toBe(modeBeforeSet); // mode unchanged
          // Run more events.
          const { state: sAfter } = runEvents(after, sAfterSet);
          if (sAfter.phase !== 'idle') {
            expect(sAfter.mode).toBe(modeBeforeSet); // still unchanged within the round
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});

// ---------------------------------------------------------------------------
// P6 — BACKSPACE on empty attempt returns same state, no effects
// ---------------------------------------------------------------------------

describe('P6: BACKSPACE on empty attempt returns same state and no effects', () => {
  it('property', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant('spell' as const),
          fc.constant('say-it' as const),
        ),
        (mode) => {
          const typing = toTyping(entry, mode);
          expect(typing.attempt).toBe('');
          const { state, effects } = roundReducer(typing, { type: 'BACKSPACE' });
          // State must be the same object (no allocation on no-op)
          expect(state).toBe(typing);
          expect(effects).toHaveLength(0);
        },
      ),
      { numRuns: 50 },
    );
  });
});

// ---------------------------------------------------------------------------
// Example tests — SUBMIT on empty attempt (REQ-2.7)
// ---------------------------------------------------------------------------

describe('SUBMIT — empty attempt', () => {
  it('REQ-2.7: SUBMIT on empty attempt returns same state, no effects', () => {
    const typing = toTyping();
    expect(typing.attempt).toBe('');
    const { state, effects } = roundReducer(typing, { type: 'SUBMIT' });
    expect(state).toBe(typing); // reference equality — same object returned
    expect(effects).toHaveLength(0);
  });

  it('REQ-2.7: SUBMIT on empty attempt after first miss still returns same state, no effects', () => {
    // After one miss the child is back in typing with misses=1 and attempt=''.
    const s0 = toTyping();
    const { state: fm } = runEvents(
      [...typeWord('xyz'), { type: 'SUBMIT' }, { type: 'FEEDBACK_DONE' }],
      s0,
    );
    expect(fm.phase).toBe('typing');
    expect(fm.misses).toBe(1);
    expect(fm.attempt).toBe('');
    const { state, effects } = roundReducer(fm, { type: 'SUBMIT' });
    expect(state).toBe(fm);
    expect(effects).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// P7 — SUBMIT on empty attempt returns same state and no effects
// ---------------------------------------------------------------------------

describe('P7: SUBMIT on empty attempt returns same state and no effects', () => {
  it('property', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant('spell' as const),
          fc.constant('say-it' as const),
        ),
        fc.integer({ min: 0, max: 1 }),
        (mode, misses) => {
          // Build a typing state with empty attempt and the given miss count.
          const base = toTyping(entry, mode);
          const typing: RoundState = { ...base, misses: misses as 0 | 1 };
          expect(typing.attempt).toBe('');
          const { state, effects } = roundReducer(typing, { type: 'SUBMIT' });
          // Must return the exact same state object — no allocation, no side-effects.
          expect(state).toBe(typing);
          expect(effects).toHaveLength(0);
        },
      ),
      { numRuns: 100 },
    );
  });
});

// ---------------------------------------------------------------------------
// Mystery in the mode type (mystery-word task 3, MYST-11.3, MYST-11.4)
// ---------------------------------------------------------------------------

describe('SET_MODE with mystery', () => {
  it('applies at once in idle and clears pendingMode', () => {
    const queued: RoundState = { ...INITIAL_ROUND_STATE, pendingMode: 'say-it' };
    const { state } = roundReducer(queued, { type: 'SET_MODE', mode: 'mystery' });
    expect(state.mode).toBe('mystery');
    expect(state.pendingMode).toBeNull();
  });

  it('queues mid-round and leaves the current mode alone', () => {
    const typing = toTyping(entry, 'spell');
    const { state } = roundReducer(typing, { type: 'SET_MODE', mode: 'mystery' });
    expect(state.mode).toBe('spell');
    expect(state.pendingMode).toBe('mystery');
  });

  it('START with pendingMode mystery starts with event.mode and never gives mystery', () => {
    const typing = toTyping(entry, 'spell');
    const { state: queued } = roundReducer(typing, { type: 'SET_MODE', mode: 'mystery' });
    const { state, effects } = roundReducer(queued, { type: 'START', entry, mode: 'say-it' });
    expect(state.mode).toBe('say-it');
    expect(state.pendingMode).toBeNull();
    expect(state.phase).toBe('listening');
    expect(effects).toContainEqual({ type: 'spellLetters', word: 'cat' });
  });

  it('START from a chosen mystery mode still uses event.mode', () => {
    const chosen: RoundState = { ...INITIAL_ROUND_STATE, mode: 'mystery' };
    const { state } = roundReducer(chosen, { type: 'START', entry, mode: 'spell' });
    expect(state.mode).toBe('spell');
  });
});

describe('P17: round store switching with three modes', () => {
  const arbMode = fc.constantFrom<'spell' | 'say-it' | 'mystery'>('spell', 'say-it', 'mystery');
  const arbStartMode = fc.constantFrom<'spell' | 'say-it'>('spell', 'say-it');

  const arbEvent: fc.Arbitrary<RoundEvent> = fc.oneof(
    arbStartMode.map((mode): RoundEvent => ({ type: 'START', entry, mode })),
    arbMode.map((mode): RoundEvent => ({ type: 'SET_MODE', mode })),
    fc.constant<RoundEvent>({ type: 'AUDIO_DONE' }),
    arbLetter.map((l): RoundEvent => ({ type: 'LETTER', letter: l })),
    fc.constant<RoundEvent>({ type: 'BACKSPACE' }),
    fc.constant<RoundEvent>({ type: 'SUBMIT' }),
    fc.constant<RoundEvent>({ type: 'FEEDBACK_DONE' }),
    fc.constant<RoundEvent>({ type: 'REVEAL_DONE' }),
  );

  it('mode changes only from idle; START never gives mystery; matches a plain model', () => {
    fc.assert(
      fc.property(fc.array(arbEvent, { maxLength: 60 }), (events) => {
        let state = INITIAL_ROUND_STATE;
        // The old reducer's mode rules, written out as a model.
        let modelMode: 'spell' | 'say-it' | 'mystery' = 'spell';
        let modelPending: 'spell' | 'say-it' | 'mystery' | null = null;

        for (const ev of events) {
          const before = state;
          state = roundReducer(state, ev).state;

          if (ev.type === 'SET_MODE') {
            if (before.phase === 'idle') {
              modelMode = ev.mode;
              modelPending = null;
            } else {
              modelPending = ev.mode;
              expect(state.mode).toBe(before.mode);
              expect(state.pendingMode).toBe(ev.mode);
            }
          } else if (ev.type === 'START') {
            const queued = modelPending === 'mystery' ? null : modelPending;
            modelMode = queued ?? ev.mode;
            modelPending = null;
            expect(state.mode).not.toBe('mystery');
          }

          if (ev.type === 'SET_MODE' && state.mode !== before.mode) {
            expect(before.phase).toBe('idle');
          }
          if (ev.type !== 'SET_MODE' && ev.type !== 'START') {
            expect(state.mode).toBe(before.mode);
          }
          expect(state.mode).toBe(modelMode);
          expect(state.pendingMode).toBe(modelPending);
        }
      }),
      { numRuns: 300 },
    );
  });
});
