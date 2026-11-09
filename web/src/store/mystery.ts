/**
 * mystery.ts — Observable store for one Mystery Word round (web layer).
 *
 * Wraps the pure `mysteryReducer` from `shared/logic/mystery.ts` and runs
 * its effects through injected handlers, like the round store does. It never
 * touches the practice engine, storage or the network (MYST-10).
 *
 * `destroy()` cancels every timer, drops every listener and makes later
 * events (late voice results, late timers) do nothing. Calling it twice is
 * harmless (MYST-15.1).
 *
 * Refs: MYST-7.4, MYST-10, MYST-15.1.
 */

import { INITIAL_MYSTERY_STATE, mysteryReducer } from '../../../shared/logic/mystery.js';
import type { MysteryEffect, MysteryEvent, MysterySfx, MysteryState } from '../../../shared/logic/mystery.js';
import type { WordEntry } from '../../../shared/types/index.js';

export type MysteryHandlers = {
  playSfx: (name: MysterySfx) => void;
  /** Say one letter (static clip, then browser voice). Resolves when done; never rejects. */
  speakLetter: (letter: string) => Promise<void>;
  /** Say the word. `isCurrent` turns false when the round moved on. Resolves when done; never rejects. */
  speakWord: (entry: WordEntry, isCurrent: () => boolean) => Promise<void>;
  /** Stop the voice that is playing (mode-switch-now). Optional. */
  stopVoice?: () => void;
  /** Schedule a delayed dispatch. Returns a cancel function. */
  scheduleTimer: (ms: number, event: MysteryEvent, dispatch: (e: MysteryEvent) => void) => () => void;
};

export type MysteryStore = {
  getState: () => MysteryState;
  dispatch: (event: MysteryEvent) => void;
  subscribe: (listener: () => void) => () => void;
  destroy: () => void;
};

/** Run a voice handler so that neither a throw nor a rejection escapes. */
function callAsync(fn: () => Promise<void>): Promise<void> {
  try {
    return Promise.resolve(fn());
  } catch {
    return Promise.resolve();
  }
}

export function createMysteryStore(handlers: MysteryHandlers): MysteryStore {
  let state: MysteryState = INITIAL_MYSTERY_STATE;
  let destroyed = false;
  /** Counts rounds started, so a late result for an old round can be told apart. */
  let roundId = 0;
  const listeners = new Set<() => void>();
  /** Cancel functions of the timers that have not fired yet. */
  const timers = new Set<() => void>();

  function runEffect(effect: MysteryEffect): void {
    switch (effect.type) {
      case 'sfx':
        handlers.playSfx(effect.name);
        break;

      case 'speakLetter':
        // A key press does not wait for its clip. A failure is ignored.
        callAsync(() => handlers.speakLetter(effect.letter)).catch(() => undefined);
        break;

      case 'speakWord': {
        const entry = effect.entry;
        const round = roundId;
        const isCurrent = (): boolean =>
          !destroyed && round === roundId && state.target === entry && state.phase !== 'idle';
        // A voice result for a round that moved on is ignored (MYST-7.4).
        const done = (): void => {
          if (!destroyed && round === roundId) dispatch({ type: 'AUDIO_DONE' });
        };
        // A failed voice counts as done (MYST-7.2).
        callAsync(() => handlers.speakWord(entry, isCurrent)).then(done, done);
        break;
      }

      case 'timer': {
        let cancel: () => void = () => undefined;
        let fired = false;
        const wrapped = (e: MysteryEvent): void => {
          fired = true;
          timers.delete(cancelOnce);
          dispatch(e);
        };
        const cancelOnce = (): void => {
          if (!fired) cancel();
        };
        timers.add(cancelOnce);
        cancel = handlers.scheduleTimer(effect.ms, effect.event, wrapped);
        break;
      }

      case 'drop':
        // Run before listeners are told (see dispatch); nothing left to do.
        break;
    }
  }

  /** Forget the round (mode-switch-now): its timers, its late voice, its voice. */
  function runDrop(): void {
    roundId += 1;
    for (const cancel of [...timers]) cancel();
    timers.clear();
    try {
      handlers.stopVoice?.();
    } catch {
      // A voice that cannot be stopped is not a reason to keep the round.
    }
  }

  function dispatch(event: MysteryEvent): void {
    if (destroyed) return;
    const result = mysteryReducer(state, event);
    const changed = result.state !== state;
    if (state.phase === 'idle' && result.state.phase === 'guessing') roundId += 1;
    state = result.state;

    // A drop is cleanup of the old round. It runs before anyone is told,
    // because a listener may start the next round and the drop must not
    // cancel that round's voice.
    if (result.effects.some((effect) => effect.type === 'drop')) runDrop();

    if (changed) {
      for (const listener of [...listeners]) listener();
    }
    for (const effect of result.effects) {
      if (destroyed) return;
      runEffect(effect);
    }
  }

  function getState(): MysteryState {
    return state;
  }

  function subscribe(listener: () => void): () => void {
    if (destroyed) return () => undefined;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function destroy(): void {
    if (destroyed) return;
    destroyed = true;
    for (const cancel of [...timers]) cancel();
    timers.clear();
    listeners.clear();
  }

  return { getState, dispatch, subscribe, destroy };
}
