/**
 * Practice engine: the one place that holds the cards and the in-session
 * memory of the pack being played.
 *
 * It joins the pure logic in `shared/logic/practice.ts` to a `CardStore`.
 * Nothing here throws or rejects to the caller, and nothing is shown to the
 * child when storage fails: play always goes on, with or without saved cards.
 *
 * Time comes from the injected `now`, timers from the injected `clock`, and
 * randomness from the injected `random`. No DOM, no network, no localStorage.
 *
 * Refs: PRAC-1 to PRAC-3, PRAC-5.7, PRAC-5.8, PRAC-6.3 to PRAC-6.5; design section 5.
 */

import type { SrsCard } from '../../../shared/types/index.js';
import {
  afterCorrect,
  afterMiss,
  afterPick,
  applyOutcome,
  chooseNextWord,
  emptySession,
  type PracticeOutcome,
  type SrsSession,
} from '../../../shared/logic/practice.js';
import type { CardStore } from '../lib/card-store.js';
import type { Clock } from '../lib/clock.js';

export const DEFAULT_LOAD_TIMEOUT_MS = 500;

export type PracticeEngine = {
  /** Make `packId` current: reset the session, load its cards (at most `loadTimeoutMs`). Never rejects. */
  loadPack(packId: string): Promise<void>;
  /** Next word of the current pack, or `null` for an empty list. Never throws. */
  next(words: readonly string[], last: string | null): string | null;
  /** Called with the result of the round. Never throws. */
  record(word: string, outcome: PracticeOutcome): void;
  /** Delete all cards of a pack; clears the state if it is the current pack. Never throws. */
  deletePack(packId: string): void;
};

export type PracticeEngineDeps = {
  store: CardStore;
  /** Timers only (the existing `Clock`): used for the load limit. */
  clock: Clock;
  /** Current time in Unix ms. */
  now: () => number;
  random: () => number;
  /** Default 500. */
  loadTimeoutMs?: number;
};

type LastPick = { readonly packId: string; readonly word: string };

/** Run `fn`, ignoring a sync throw and a rejection. */
function swallow(fn: () => Promise<void>): void {
  try {
    fn().catch(() => undefined);
  } catch {
    // Storage failures never reach the child (PRAC-5.7).
  }
}

export function createPracticeEngine(deps: PracticeEngineDeps): PracticeEngine {
  const loadTimeoutMs = deps.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS;

  let packId: string | null = null;
  let cards = new Map<string, SrsCard>();
  let session: SrsSession = emptySession();
  let lastPick: LastPick | null = null;
  let packSize = 0;
  let loadToken = 0;

  function reset(): void {
    cards = new Map();
    session = emptySession();
    lastPick = null;
    packSize = 0;
  }

  function loadPack(id: string): Promise<void> {
    loadToken += 1;
    const token = loadToken;
    packId = id;
    reset();

    return new Promise<void>((resolve) => {
      let done = false;
      let timer: unknown = null;

      const finish = (loaded: unknown): void => {
        if (done) return; // a result after the limit is ignored (D8)
        done = true;
        if (timer !== null) deps.clock.clearTimeout(timer);
        try {
          if (Array.isArray(loaded) && token === loadToken) {
            const next = new Map<string, SrsCard>();
            for (const c of loaded as SrsCard[]) {
              if (c.packId === id) next.set(c.word, c);
            }
            cards = next;
          }
        } catch {
          // keep the empty map
        }
        resolve();
      };

      timer = deps.clock.setTimeout(() => finish(null), loadTimeoutMs);
      try {
        deps.store.loadPack(id).then(finish, () => finish(null));
      } catch {
        finish(null);
      }
    });
  }

  function next(words: readonly string[], last: string | null): string | null {
    try {
      const word = chooseNextWord(words, cards, session, deps.now(), last, deps.random);
      if (word === null) {
        lastPick = null;
        return null;
      }
      session = afterPick(session, word);
      lastPick = { packId: packId ?? '', word };
      packSize = new Set(words).size;
      return word;
    } catch {
      return null;
    }
  }

  function record(word: string, outcome: PracticeOutcome): void {
    try {
      const pick = lastPick;
      // A result for anything but the last pick of the current pack is ignored (PRAC-6.5).
      if (packId === null || pick === null || pick.packId !== packId || pick.word !== word) return;
      lastPick = null;

      const card = applyOutcome(cards.get(word), packId, word, outcome, deps.now());
      cards.set(word, card);
      session =
        outcome === 'missed'
          ? afterMiss(session, word, packSize, deps.random)
          : afterCorrect(session, word);

      const store = deps.store;
      swallow(() => store.saveCard(card));
    } catch {
      // never break a round
    }
  }

  function deletePack(id: string): void {
    try {
      const store = deps.store;
      swallow(() => store.deletePack(id));
      if (id === packId) {
        loadToken += 1; // a pending load for this pack is ignored
        packId = null;
        reset();
      }
    } catch {
      // never break the app
    }
  }

  return { loadPack, next, record, deletePack };
}
