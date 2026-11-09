/**
 * round.ts — Pure round-state reducer for Spellbound.
 *
 * roundReducer(state, event) returns a new { state, effects } tuple.
 * No timers, no audio, no I/O, no DOM references — all side-effecting work
 * is described as plain RoundEffect objects for the caller to execute.
 *
 * Refs: REQ-2.3, REQ-2.4, REQ-2.6, REQ-2.7, REQ-3.1–REQ-3.5,
 *       REQ-4.1, REQ-4.5, REQ-7.1, REQ-8.1, REQ-9.1, REQ-9.2 (as changed by
 *       `.kiro/specs/mode-switch-now/`).
 */

import type { WordEntry, RoundState, GameMode } from '../types/index.js';
import { grade } from './grading.js';

// ---------------------------------------------------------------------------
// Event types
// ---------------------------------------------------------------------------

export type RoundEvent =
  | { type: 'START'; entry: WordEntry; mode: 'spell' | 'say-it' }
  | { type: 'AUDIO_DONE' }
  | { type: 'LETTER'; letter: string }
  | { type: 'BACKSPACE' }
  | { type: 'SUBMIT' }
  | { type: 'FEEDBACK_DONE' }
  | { type: 'REVEAL_DONE' }
  | { type: 'SET_MODE'; mode: GameMode };

// ---------------------------------------------------------------------------
// Effect types (plain data — no side effects)
// ---------------------------------------------------------------------------

export type SfxName = 'key-click' | 'correct' | 'miss' | 'reveal';

export type RoundEffect =
  | { type: 'sfx'; name: SfxName }
  | { type: 'speakWord'; word: string }
  | { type: 'spellLetters'; word: string }
  | { type: 'srs'; word: string; outcome: 'correct' | 'missed' }
  | { type: 'timer'; ms: number; event: RoundEvent }
  /**
   * Forget the old round (mode-switch-now): cancel its timers, ignore the end
   * of its audio, stop the voice. Run by the store before listeners are told.
   */
  | { type: 'drop' };

// ---------------------------------------------------------------------------
// Initial state
// ---------------------------------------------------------------------------

export const INITIAL_ROUND_STATE: RoundState = {
  phase: 'idle',
  target: null,
  attempt: '',
  misses: 0,
  mode: 'spell',
  pendingMode: null,
};

// ---------------------------------------------------------------------------
// Reducer
// ---------------------------------------------------------------------------

/**
 * Pure reducer. Returns a new state and an array of effects.
 * The caller (store) is responsible for running each effect.
 */
export function roundReducer(
  state: RoundState,
  event: RoundEvent,
): { state: RoundState; effects: RoundEffect[] } {
  switch (event.type) {
    // -----------------------------------------------------------------------
    case 'START': {
      // Apply pending mode if one was queued mid-round. A queued 'mystery' is
      // read by the toy screen, not here: this reducer never runs that game.
      const queued = state.pendingMode === 'mystery' ? null : state.pendingMode;
      const activeMode = queued ?? event.mode;
      const newState: RoundState = {
        phase: 'listening',
        target: event.entry,
        attempt: '',
        misses: 0,
        mode: activeMode,
        pendingMode: null,
      };
      const audioEffect: RoundEffect =
        activeMode === 'spell'
          ? { type: 'speakWord', word: event.entry.word }
          : { type: 'spellLetters', word: event.entry.word };
      return { state: newState, effects: [audioEffect] };
    }

    // -----------------------------------------------------------------------
    case 'AUDIO_DONE': {
      if (state.phase !== 'listening') return { state, effects: [] };
      return { state: { ...state, phase: 'typing' }, effects: [] };
    }

    // -----------------------------------------------------------------------
    case 'LETTER': {
      if (state.phase !== 'typing') return { state, effects: [] };
      const ch = event.letter.toLowerCase();
      if (!/^[a-z]$/.test(ch)) return { state, effects: [] };
      if (state.attempt.length >= 20) return { state, effects: [] };
      return {
        state: { ...state, attempt: state.attempt + ch },
        effects: [{ type: 'sfx', name: 'key-click' }],
      };
    }

    // -----------------------------------------------------------------------
    case 'BACKSPACE': {
      if (state.phase !== 'typing') return { state, effects: [] };
      // REQ-2.6: BACKSPACE on empty — same state, no effects.
      if (state.attempt.length === 0) return { state, effects: [] };
      return {
        state: { ...state, attempt: state.attempt.slice(0, -1) },
        effects: [{ type: 'sfx', name: 'key-click' }],
      };
    }

    // -----------------------------------------------------------------------
    case 'SUBMIT': {
      if (state.phase !== 'typing') return { state, effects: [] };
      if (state.target === null) return { state, effects: [] };
      // REQ-2.7: SUBMIT on empty attempt — same state, no effects.
      if (state.attempt.length === 0) return { state, effects: [] };

      const result = grade(state.attempt, state.target);

      if (result.outcome === 'correct') {
        return {
          state: { ...state, phase: 'feedback-correct', attempt: '' },
          effects: [
            { type: 'sfx', name: 'correct' },
            { type: 'srs', word: state.target.word, outcome: 'correct' },
            { type: 'timer', ms: 2000, event: { type: 'FEEDBACK_DONE' } },
          ],
        };
      }

      // First miss (misses was 0)
      if (state.misses === 0) {
        return {
          state: { ...state, phase: 'feedback-miss', misses: 1, attempt: '' },
          effects: [
            { type: 'sfx', name: 'miss' },
            { type: 'timer', ms: 200, event: { type: 'FEEDBACK_DONE' } },
          ],
        };
      }

      // Second miss (misses was 1) — reveal
      return {
        state: { ...state, phase: 'reveal', misses: 2, attempt: '' },
        effects: [
          { type: 'sfx', name: 'reveal' },
          { type: 'srs', word: state.target.word, outcome: 'missed' },
          { type: 'timer', ms: 2000, event: { type: 'REVEAL_DONE' } },
        ],
      };
    }

    // -----------------------------------------------------------------------
    case 'FEEDBACK_DONE': {
      if (state.phase === 'feedback-correct') {
        return { state: { ...state, phase: 'idle', target: null }, effects: [] };
      }
      if (state.phase === 'feedback-miss') {
        return { state: { ...state, phase: 'typing', attempt: '' }, effects: [] };
      }
      return { state, effects: [] };
    }

    // -----------------------------------------------------------------------
    case 'REVEAL_DONE': {
      if (state.phase !== 'reveal') return { state, effects: [] };
      return { state: { ...state, phase: 'idle', target: null }, effects: [] };
    }

    // -----------------------------------------------------------------------
    case 'SET_MODE': {
      // Changed by mode-switch-now (REQ-9.1, REQ-9.2). The mode already shown
      // is a no-op: same state object, no effects, so no restart and no sound.
      const shown = state.pendingMode ?? state.mode;

      if (state.phase === 'idle') {
        if (event.mode === state.mode && state.pendingMode === null) return { state, effects: [] };
        return { state: { ...state, mode: event.mode, pendingMode: null }, effects: [] };
      }

      if (event.mode === shown) return { state, effects: [] };

      // The outcome is showing: let it finish, apply at the next START.
      if (state.phase === 'feedback-correct' || state.phase === 'reveal') {
        return { state: { ...state, pendingMode: event.mode }, effects: [] };
      }

      // listening / typing / feedback-miss: switch at once. The word is
      // dropped, not answered: no `srs` effect, whatever was typed or missed.
      if (event.mode === state.mode) {
        // Only a stale pendingMode differs from what is shown: just forget it.
        return { state: { ...state, pendingMode: null }, effects: [] };
      }
      if (event.mode === 'mystery') {
        // The host sees `idle` and starts a Mystery round with a bag word.
        return {
          state: { ...INITIAL_ROUND_STATE, mode: 'mystery' },
          effects: [{ type: 'drop' }],
        };
      }

      const target = state.target;
      if (target === null) {
        // Cannot happen outside idle; stay safe and just apply the mode.
        return { state: { ...state, mode: event.mode, pendingMode: null }, effects: [] };
      }
      const audioEffect: RoundEffect =
        event.mode === 'spell'
          ? { type: 'speakWord', word: target.word }
          : { type: 'spellLetters', word: target.word };
      return {
        // The SAME word, started again in the new mode.
        state: { phase: 'listening', target, attempt: '', misses: 0, mode: event.mode, pendingMode: null },
        effects: [{ type: 'drop' }, audioEffect],
      };
    }

    // -----------------------------------------------------------------------
    default: {
      // Exhaustiveness check — TypeScript will error here if an event is unhandled.
      const _exhaustive: never = event;
      return { state, effects: [] };
    }
  }
}
