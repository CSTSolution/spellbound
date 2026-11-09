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
import type { GameMode, RoundState, WordEntry } from '../types/index.js';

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
    // An outcome is showing (REQ-9.2): the mode is queued, then START picks it up.
    const typing = toTyping(entry, 'spell');
    const { state: typed } = runEvents(typeWord('cat'), typing);
    const { state: showing } = roundReducer(typed, { type: 'SUBMIT' });
    expect(showing.phase).toBe('feedback-correct');
    const { state: withPending } = roundReducer(showing, { type: 'SET_MODE', mode: 'say-it' });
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
// Example tests — SET_MODE (REQ-9.1, REQ-9.2, as changed by mode-switch-now)
// ---------------------------------------------------------------------------

type PlayMode = 'spell' | 'say-it';

/** A state in each round phase, for the given mode. `typing` has letters typed and one miss. */
function reachPhase(phase: RoundState['phase'], mode: PlayMode): RoundState {
  const typing = toTyping(entry, mode);
  switch (phase) {
    case 'idle':
      return { ...INITIAL_ROUND_STATE, mode };
    case 'listening':
      return roundReducer(INITIAL_ROUND_STATE, { type: 'START', entry, mode }).state;
    case 'typing': {
      const { state: missed } = runEvents([...typeWord('xyz'), { type: 'SUBMIT' }, { type: 'FEEDBACK_DONE' }], typing);
      return runEvents(typeWord('ca'), missed).state; // misses 1, attempt 'ca'
    }
    case 'feedback-miss':
      return runEvents([...typeWord('xyz'), { type: 'SUBMIT' }], typing).state;
    case 'feedback-correct':
      return runEvents([...typeWord('cat'), { type: 'SUBMIT' }], typing).state;
    case 'reveal':
      return runEvents(
        [...typeWord('xyz'), { type: 'SUBMIT' }, { type: 'FEEDBACK_DONE' }, ...typeWord('abc'), { type: 'SUBMIT' }],
        typing,
      ).state;
  }
}

const ALL_MODES = ['spell', 'say-it', 'mystery'] as const;

describe('SET_MODE', () => {
  it('applies immediately in idle', () => {
    const { state } = roundReducer(INITIAL_ROUND_STATE, { type: 'SET_MODE', mode: 'say-it' });
    expect(state.mode).toBe('say-it');
    expect(state.pendingMode).toBeNull();
  });

  it('idle, the mode already chosen: same state object, no effects', () => {
    const { state, effects } = roundReducer(INITIAL_ROUND_STATE, { type: 'SET_MODE', mode: 'spell' });
    expect(state).toBe(INITIAL_ROUND_STATE);
    expect(effects).toEqual([]);
  });

  describe.each(['listening', 'typing', 'feedback-miss'] as const)('in %s: switches at once (MS-1)', (phase) => {
    describe.each(['spell', 'say-it'] as const)('from %s', (from) => {
      const before = reachPhase(phase, from);

      it('sanity: the helper reached the phase', () => {
        expect(before.phase).toBe(phase);
        expect(before.mode).toBe(from);
      });

      it.each(ALL_MODES)('tapping %s', (to) => {
        const { state, effects } = roundReducer(before, { type: 'SET_MODE', mode: to });
        expect(effects.some((e) => e.type === 'srs')).toBe(false); // MS-7

        if (to === from) {
          // MS-6: the mode already shown does nothing at all.
          expect(state).toBe(before);
          expect(effects).toEqual([]);
        } else if (to === 'mystery') {
          // MS-3: the word is dropped; idle makes the host start Mystery.
          expect(state).toEqual({ ...INITIAL_ROUND_STATE, mode: 'mystery' });
          expect(effects).toEqual([{ type: 'drop' }]);
        } else {
          // MS-2: the SAME word, started again in the new mode.
          expect(state).toEqual({
            phase: 'listening',
            target: entry,
            attempt: '',
            misses: 0,
            mode: to,
            pendingMode: null,
          });
          const audio: RoundEffect =
            to === 'spell' ? { type: 'speakWord', word: 'cat' } : { type: 'spellLetters', word: 'cat' };
          expect(effects).toEqual([{ type: 'drop' }, audio]);
        }
      });
    });
  });

  describe.each(['feedback-correct', 'reveal'] as const)('in %s: the outcome finishes (MS-5)', (phase) => {
    describe.each(['spell', 'say-it'] as const)('from %s', (from) => {
      const before = reachPhase(phase, from);

      it.each(ALL_MODES)('tapping %s', (to) => {
        const { state, effects } = roundReducer(before, { type: 'SET_MODE', mode: to });
        expect(effects).toEqual([]);
        if (to === from) {
          expect(state).toBe(before);
        } else {
          expect(state).toEqual({ ...before, pendingMode: to });
          expect(state.phase).toBe(phase);
          expect(state.mode).toBe(from);
        }
      });

      it('tapping the mode already waiting does nothing', () => {
        const other: GameMode = from === 'spell' ? 'say-it' : 'spell';
        const { state: waiting } = roundReducer(before, { type: 'SET_MODE', mode: other });
        const again = roundReducer(waiting, { type: 'SET_MODE', mode: other });
        expect(again.state).toBe(waiting);
        expect(again.effects).toEqual([]);
      });

      it('the waiting mode applies at the next START', () => {
        const other: GameMode = from === 'spell' ? 'say-it' : 'spell';
        const { state: waiting } = roundReducer(before, { type: 'SET_MODE', mode: other });
        const idle = roundReducer(waiting, { type: phase === 'reveal' ? 'REVEAL_DONE' : 'FEEDBACK_DONE' }).state;
        const next = roundReducer(idle, { type: 'START', entry, mode: from });
        expect(next.state.mode).toBe(other);
        expect(next.state.pendingMode).toBeNull();
      });
    });
  });

  it('a dropped word with a typed attempt and a miss is forgotten: the restart is clean', () => {
    const typing = reachPhase('typing', 'spell');
    expect(typing.attempt).toBe('ca');
    expect(typing.misses).toBe(1);
    const { state } = roundReducer(typing, { type: 'SET_MODE', mode: 'say-it' });
    expect(state.attempt).toBe('');
    expect(state.misses).toBe(0);
    // Nothing typed before the switch counts: the audio must finish again first.
    expect(roundReducer(state, { type: 'LETTER', letter: 'c' }).state).toBe(state);
  });

  it('after a restart, the old FEEDBACK_DONE timer does nothing', () => {
    const missed = reachPhase('feedback-miss', 'spell');
    const { state: restarted } = roundReducer(missed, { type: 'SET_MODE', mode: 'say-it' });
    const late = roundReducer(restarted, { type: 'FEEDBACK_DONE' });
    expect(late.state).toBe(restarted);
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

/** The same without SET_MODE: a switch restarts the word, so "misses never decrease" is per word. */
const arbNoModeEvent: fc.Arbitrary<RoundEvent> = arbMidRoundEvent.filter((e) => e.type !== 'SET_MODE');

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
      fc.property(fc.array(arbNoModeEvent, { maxLength: 40 }), (events) => {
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
// P5 — SET_MODE while the word is heard or typed switches at once (changed by
// mode-switch-now; it used to say "never changes the current round mode")
// ---------------------------------------------------------------------------

describe('P5: random events mixed with mode taps', () => {
  const arbTap: fc.Arbitrary<RoundEvent> = fc
    .constantFrom<GameMode>('spell', 'say-it', 'mystery')
    .map((mode): RoundEvent => ({ type: 'SET_MODE', mode }));

  const arbStep: fc.Arbitrary<RoundEvent> = fc.oneof(
    { weight: 3, arbitrary: arbNoModeEvent },
    { weight: 2, arbitrary: arbTap },
  );

  const isOutcome = (s: RoundState): boolean => s.phase === 'feedback-correct' || s.phase === 'reveal';

  /**
   * The host (ToyScreen) in the model: when the store is idle it starts the next
   * round in the mode shown. A Mystery round runs outside this reducer, so for
   * 'mystery' the host only commits the choice, as `startNextRound` does.
   */
  function hostStart(state: RoundState): RoundState {
    if (state.phase !== 'idle') return state;
    const next = state.pendingMode ?? state.mode;
    if (next === 'mystery') return roundReducer(state, { type: 'SET_MODE', mode: 'mystery' }).state;
    return roundReducer(state, { type: 'START', entry, mode: next }).state;
  }

  it('the pressed mode matches the running round; the attempt stays valid; a dropped word emits no srs', () => {
    fc.assert(
      fc.property(fc.array(arbStep, { maxLength: 60 }), (events) => {
        let state = hostStart(INITIAL_ROUND_STATE);
        let srsEmitted = 0;
        let outcomesEntered = 0;

        for (const ev of events) {
          const before = state;
          const r = roundReducer(state, ev);
          const srs = r.effects.filter((e) => e.type === 'srs').length;
          srsEmitted += srs;
          // A mode tap never records anything: a dropped word is not a result (MS-7).
          if (ev.type === 'SET_MODE') expect(srs).toBe(0);
          // Every recorded result is a word that really ended in an outcome phase.
          if (!isOutcome(before) && isOutcome(r.state)) outcomesEntered += 1;
          state = hostStart(r.state);

          expect(state.attempt).toMatch(/^[a-z]{0,20}$/);
          expect(state.misses).toBeLessThanOrEqual(2);
          // Idle only lasts while Mystery runs; the mode shown is then 'mystery'.
          if (state.phase === 'idle') {
            expect(state.mode).toBe('mystery');
            expect(state.pendingMode).toBeNull();
          } else {
            expect(state.mode).not.toBe('mystery');
          }
          // While the word is heard or typed nothing waits, so the pressed mode
          // (pendingMode ?? mode) is the mode of the running round (MS-1, MS-10).
          if (state.phase === 'listening' || state.phase === 'typing' || state.phase === 'feedback-miss') {
            expect(state.pendingMode).toBeNull();
          }
        }
        expect(srsEmitted).toBe(outcomesEntered);
      }),
      { numRuns: 300 },
    );
  });

  it('once any outcome has finished, the last mode tapped is the mode that runs', () => {
    fc.assert(
      fc.property(fc.array(arbStep, { maxLength: 40 }), arbTap, (events, lastTap) => {
        if (lastTap.type !== 'SET_MODE') return;
        let state = hostStart(INITIAL_ROUND_STATE);
        for (const ev of events) state = hostStart(roundReducer(state, ev).state);

        state = hostStart(roundReducer(state, lastTap).state);
        // Let any outcome finish; the next round then starts in the mode shown.
        if (state.phase === 'feedback-correct') state = hostStart(roundReducer(state, { type: 'FEEDBACK_DONE' }).state);
        if (state.phase === 'reveal') state = hostStart(roundReducer(state, { type: 'REVEAL_DONE' }).state);

        expect(state.mode).toBe(lastTap.mode);
        expect(state.pendingMode).toBeNull();
      }),
      { numRuns: 300 },
    );
  });

  it('SET_MODE in feedback-correct or reveal changes nothing but pendingMode until START', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<'feedback-correct' | 'reveal'>('feedback-correct', 'reveal'),
        fc.constantFrom<GameMode>('spell', 'say-it', 'mystery'),
        (phase, mode) => {
          const before = reachPhase(phase, 'spell');
          const after = roundReducer(before, { type: 'SET_MODE', mode }).state;
          expect({ ...after, pendingMode: null }).toEqual({ ...before, pendingMode: null });
        },
      ),
      { numRuns: 30 },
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

  it('queues while an outcome shows and leaves the current mode alone (mode-switch-now: other phases switch at once)', () => {
    const showing = reachPhase('feedback-correct', 'spell');
    const { state } = roundReducer(showing, { type: 'SET_MODE', mode: 'mystery' });
    expect(state.mode).toBe('spell');
    expect(state.pendingMode).toBe('mystery');
  });

  it('START with pendingMode mystery starts with event.mode and never gives mystery', () => {
    const showing = reachPhase('feedback-correct', 'spell');
    const { state: queued } = roundReducer(showing, { type: 'SET_MODE', mode: 'mystery' });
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

  it('START never gives mystery; mode and pendingMode match a plain model (mode-switch-now rules)', () => {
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
            const shown: GameMode = modelPending ?? modelMode;
            const outcome = before.phase === 'feedback-correct' || before.phase === 'reveal';
            if (before.phase === 'idle') {
              modelMode = ev.mode;
              modelPending = null;
            } else if (ev.mode === shown) {
              // the mode already shown: nothing
            } else if (outcome) {
              modelPending = ev.mode; // the outcome finishes first (mode-switch-now MS-5)
            } else {
              modelMode = ev.mode; // switches at once (MS-1)
              modelPending = null;
            }
          } else if (ev.type === 'START') {
            const queued: GameMode | null = modelPending === 'mystery' ? null : modelPending;
            modelMode = queued ?? ev.mode;
            modelPending = null;
            expect(state.mode).not.toBe('mystery');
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
