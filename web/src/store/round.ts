/**
 * round.ts — Observable round store for Spellbound (web layer).
 *
 * Wraps the pure `roundReducer` from `shared/logic/round.ts` and runs
 * effects through injected handler functions, keeping the store fully
 * testable with fakes.
 *
 * Usage:
 *   const store = createRoundStore(effectHandlers);
 *   const unsub = store.subscribe(() => render(store.getState()));
 *   store.dispatch({ type: 'START', entry, mode: 'spell' });
 */

import {
  roundReducer,
  INITIAL_ROUND_STATE,
} from '../../../shared/logic/round.js';
import type { RoundEvent, RoundEffect, SfxName } from '../../../shared/logic/round.js';
import type { RoundState } from '../../../shared/types/index.js';

// ---------------------------------------------------------------------------
// Effect handlers — injected so the store is testable without real audio/SRS
// ---------------------------------------------------------------------------

export type EffectHandlers = {
  /** Play a synthesised sound effect (suppressed in quiet mode by the handler). */
  playSfx: (name: SfxName) => void;
  /** Start TTS playback for a whole word; resolves when done. */
  speakWord: (word: string) => Promise<void>;
  /** Spell a word letter-by-letter via TTS; resolves when done. */
  spellLetters: (word: string) => Promise<void>;
  /** Record an SRS outcome for a word. */
  recordSrs: (word: string, outcome: 'correct' | 'missed') => void;
  /**
   * Schedule a delayed dispatch. Returns a cancel function.
   * The store calls this for every `timer` effect; the handler is typically
   * `(ms, event, dispatch) => { const id = setTimeout(() => dispatch(event), ms); return () => clearTimeout(id); }`
   */
  scheduleTimer: (
    ms: number,
    event: RoundEvent,
    dispatch: (event: RoundEvent) => void,
  ) => () => void;
};

// ---------------------------------------------------------------------------
// Store interface
// ---------------------------------------------------------------------------

export type RoundStore = {
  /** Return the current (immutable) state snapshot. */
  getState: () => RoundState;
  /** Dispatch an event; synchronously updates state and runs effects. */
  dispatch: (event: RoundEvent) => void;
  /**
   * Subscribe to state changes. The listener is called synchronously after
   * every dispatch that produces a new state.
   * Returns an unsubscribe function.
   */
  subscribe: (listener: () => void) => () => void;
};

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Create a round store with the given effect handlers.
 *
 * @param handlers  Injected implementations of audio, SRS, and timer side-effects.
 */
export function createRoundStore(handlers: EffectHandlers): RoundStore {
  let state: RoundState = INITIAL_ROUND_STATE;
  const listeners = new Set<() => void>();
  // Keep track of active timer cancellers so we can clean them up on re-start.
  const timerCancels: Array<() => void> = [];

  function cancelAllTimers(): void {
    for (const cancel of timerCancels) cancel();
    timerCancels.length = 0;
  }

  function runEffect(effect: RoundEffect): void {
    switch (effect.type) {
      case 'sfx':
        handlers.playSfx(effect.name);
        break;

      case 'speakWord':
        handlers
          .speakWord(effect.word)
          .then(
            () => dispatch({ type: 'AUDIO_DONE' }),
            () => dispatch({ type: 'AUDIO_DONE' }), // treat failure as done
          );
        break;

      case 'spellLetters':
        handlers
          .spellLetters(effect.word)
          .then(
            () => dispatch({ type: 'AUDIO_DONE' }),
            () => dispatch({ type: 'AUDIO_DONE' }), // treat failure as done
          );
        break;

      case 'srs':
        handlers.recordSrs(effect.word, effect.outcome);
        break;

      case 'timer': {
        const cancel = handlers.scheduleTimer(effect.ms, effect.event, dispatch);
        timerCancels.push(cancel);
        break;
      }
    }
  }

  function dispatch(event: RoundEvent): void {
    // Cancel pending timers when starting a new round to avoid stale events.
    if (event.type === 'START') cancelAllTimers();

    const result = roundReducer(state, event);
    const changed = result.state !== state;
    state = result.state;

    // Notify subscribers before running effects so components see the new
    // state synchronously (e.g. to start a CSS animation).
    if (changed) {
      for (const listener of listeners) listener();
    }

    for (const effect of result.effects) {
      runEffect(effect);
    }
  }

  function getState(): RoundState {
    return state;
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return { getState, dispatch, subscribe };
}
