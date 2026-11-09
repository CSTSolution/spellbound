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
   * Stop the voice that is playing (mode-switch-now). Called when a round is
   * dropped, before the next round starts. Optional so older fakes still work.
   */
  stopVoice?: () => void;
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
  /**
   * Counts the rounds and drops so far. The end of a speech counts only if the
   * epoch is still the one it started in, so a clip of a dropped round cannot
   * move the new round (mode-switch-now MS-8).
   */
  let epoch = 0;

  function cancelAllTimers(): void {
    for (const cancel of timerCancels) cancel();
    timerCancels.length = 0;
  }

  /** Forget the old round: its timers, the end of its audio, its voice. */
  function runDrop(): void {
    cancelAllTimers();
    epoch += 1;
    handlers.stopVoice?.();
  }

  function runEffect(effect: RoundEffect, effectEpoch: number): void {
    const audioDone = (): void => {
      if (effectEpoch === epoch) dispatch({ type: 'AUDIO_DONE' });
    };
    switch (effect.type) {
      case 'sfx':
        handlers.playSfx(effect.name);
        break;

      case 'speakWord':
        // A failure counts as done.
        handlers.speakWord(effect.word).then(audioDone, audioDone);
        break;

      case 'spellLetters':
        handlers.spellLetters(effect.word).then(audioDone, audioDone);
        break;

      case 'srs':
        handlers.recordSrs(effect.word, effect.outcome);
        break;

      case 'timer': {
        const cancel = handlers.scheduleTimer(effect.ms, effect.event, dispatch);
        timerCancels.push(cancel);
        break;
      }

      case 'drop':
        // Run before listeners are told (see dispatch); nothing left to do.
        break;
    }
  }

  function dispatch(event: RoundEvent): void {
    // Cancel pending timers when starting a new round to avoid stale events.
    if (event.type === 'START') {
      cancelAllTimers();
      epoch += 1;
    }

    const result = roundReducer(state, event);
    const changed = result.state !== state;
    state = result.state;

    // A drop is cleanup of the old round. It runs before anyone is told,
    // because a listener may start the next round and the drop must not
    // cancel that round's timers or stop its voice.
    if (result.effects.some((effect) => effect.type === 'drop')) runDrop();
    const effectEpoch = epoch;

    // Notify subscribers before running effects so components see the new
    // state synchronously (e.g. to start a CSS animation).
    if (changed) {
      for (const listener of listeners) listener();
    }

    for (const effect of result.effects) {
      runEffect(effect, effectEpoch);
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
