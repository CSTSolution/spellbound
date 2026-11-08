/**
 * Practice helpers for Spellbound: card updates, in-session returns and
 * the choice of the next word.
 *
 * Pure functions; no I/O, no clock reads, no Math.random, no DOM references.
 * Time and randomness are always passed in.
 */

import type { SrsCard } from '../types/index.js';
import { scheduleCorrect, scheduleIncorrect } from './srs.js';

export type PracticeOutcome = 'correct' | 'missed';

export type SessionReturn = { readonly word: string; readonly atPick: number };

/** In-session memory. Never stored. */
export type SrsSession = {
  /** Picks made so far in this session for this pack. The next pick has this index. */
  readonly pickCount: number;
  /** At most one entry per word. */
  readonly returns: readonly SessionReturn[];
};

export const SESSION_GAP_MIN = 2;
export const SESSION_GAP_MAX = 4;
export const NEW_WORD_WINDOW = 3;

/** A card for a word that has never been answered. */
export function newCard(packId: string, word: string): SrsCard {
  return { packId, word, intervalDays: 0, easeFactor: 2.5, dueAt: 0, streak: 0 };
}

/** The card after one answer. A missed answer also records `lastMissedAt`. */
export function applyOutcome(
  card: SrsCard | undefined,
  packId: string,
  word: string,
  outcome: PracticeOutcome,
  now: number,
): SrsCard {
  const base = card ?? newCard(packId, word);
  if (outcome === 'correct') {
    return scheduleCorrect(base, now);
  }
  return { ...scheduleIncorrect(base, now), lastMissedAt: now };
}

export function emptySession(): SrsSession {
  return { pickCount: 0, returns: [] };
}

/** One more pick has been made. */
export function afterPick(s: SrsSession): SrsSession {
  return { pickCount: s.pickCount + 1, returns: s.returns };
}

/**
 * Number of other words between a miss and the return of the missed word.
 * 2 to 4, but never more than the number of other words in a small pack.
 */
export function returnGap(packSize: number, random: () => number): number {
  if (packSize <= 1) return 0;
  const span = SESSION_GAP_MAX - SESSION_GAP_MIN + 1;
  const step = Math.min(span - 1, Math.max(0, Math.floor(random() * span)));
  const g = SESSION_GAP_MIN + step;
  return Math.min(g, Math.max(1, packSize - 1));
}

/** A word was missed: schedule (or replace) its return. */
export function afterMiss(
  s: SrsSession,
  word: string,
  packSize: number,
  random: () => number,
): SrsSession {
  const gap = returnGap(packSize, random);
  const kept = s.returns.filter((r) => r.word !== word);
  return { pickCount: s.pickCount, returns: [...kept, { word, atPick: s.pickCount + gap }] };
}

/** A word was answered correctly: clear its return. */
export function afterCorrect(s: SrsSession, word: string): SrsSession {
  return { pickCount: s.pickCount, returns: s.returns.filter((r) => r.word !== word) };
}

/**
 * Choose the next word of a pack, or `null` for an empty pack.
 *
 * Order of preference: (a) a due in-session return, (b) a card due by the
 * clock, (c) a never-seen word, (d) the card that is due soonest.
 * `random` is read only in step (c).
 */
export function chooseNextWord(
  words: readonly string[],
  cards: ReadonlyMap<string, SrsCard>,
  session: SrsSession,
  now: number,
  last: string | null,
  random: () => number,
): string | null {
  // 1. Pool: distinct words in pack order.
  const pool = [...new Set(words)];
  const first = pool[0];
  if (first === undefined) return null;
  if (pool.length === 1) return first;

  // 2. Never repeat the last word (the pool has 2 or more words here).
  const candidates = pool.filter((w) => w !== last);

  // 3. (a) Due in-session returns: lowest atPick, ties by pack order.
  let best: string | null = null;
  let bestAt = Infinity;
  for (const w of candidates) {
    const ret = session.returns.find((r) => r.word === w);
    if (ret !== undefined && ret.atPick <= session.pickCount && ret.atPick < bestAt) {
      best = w;
      bestAt = ret.atPick;
    }
  }
  if (best !== null) return best;

  // 4. (b) Cards due by the clock: most overdue first, ties by pack order.
  let bestDue = Infinity;
  for (const w of candidates) {
    const card = cards.get(w);
    if (card !== undefined && card.dueAt <= now && card.dueAt < bestDue) {
      best = w;
      bestDue = card.dueAt;
    }
  }
  if (best !== null) return best;

  // 5. (c) Never-seen words: a random pick among the first few, in pack order.
  const unseen = candidates.filter((w) => !cards.has(w));
  if (unseen.length > 0) {
    const n = Math.min(NEW_WORD_WINDOW, unseen.length);
    const index = Math.min(n - 1, Math.max(0, Math.floor(random() * n)));
    return unseen[index] ?? unseen[0] ?? null;
  }

  // 6. (d) Soonest due card, ties by pack order.
  bestDue = Infinity;
  for (const w of candidates) {
    const card = cards.get(w);
    if (card !== undefined && card.dueAt < bestDue) {
      best = w;
      bestDue = card.dueAt;
    }
  }
  return best ?? candidates[0] ?? null;
}
