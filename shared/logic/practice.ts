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

/** The index of the most recent pick of a word in this session. */
export type SessionPick = { readonly word: string; readonly at: number };

/** In-session memory. Never stored. A plain value. */
export type SrsSession = {
  /** Picks made so far in this session for this pack. The next pick has this index. */
  readonly pickCount: number;
  /** At most one entry per word. */
  readonly returns: readonly SessionReturn[];
  /** At most one entry per word: the index of its latest pick. Used for fairness. */
  readonly lastPicks: readonly SessionPick[];
};

export const SESSION_GAP_MIN = 2;
export const SESSION_GAP_MAX = 4;
export const NEW_WORD_WINDOW = 3;
/** Fairness window: K = FAIRNESS_PER_WORD * n + FAIRNESS_BASE for a pack of n distinct words. */
export const FAIRNESS_PER_WORD = 3;
export const FAIRNESS_BASE = 4;

/**
 * K, the fairness window for a pack of `packSize` distinct words: in any K
 * consecutive picks of one session, every word of the pack is chosen.
 */
export function fairnessWindow(packSize: number): number {
  return FAIRNESS_PER_WORD * Math.max(0, packSize) + FAIRNESS_BASE;
}

/** A card for a word that has never been answered. */
export function newCard(packId: string, word: string): SrsCard {
  return { packId, word, intervalDays: 0, easeFactor: 2.5, dueAt: 0, streak: 0 };
}

/** The card after one answer. Both outcomes set `lastSeenAt`; a miss also sets `lastMissedAt`. */
export function applyOutcome(
  card: SrsCard | undefined,
  packId: string,
  word: string,
  outcome: PracticeOutcome,
  now: number,
): SrsCard {
  const base = card ?? newCard(packId, word);
  if (outcome === 'correct') {
    return { ...scheduleCorrect(base, now), lastSeenAt: now };
  }
  return { ...scheduleIncorrect(base, now), lastMissedAt: now, lastSeenAt: now };
}

export function emptySession(): SrsSession {
  return { pickCount: 0, returns: [], lastPicks: [] };
}

/** `word` was picked: it has the pick index `pickCount`; one more pick has been made. */
export function afterPick(s: SrsSession, word: string): SrsSession {
  return {
    pickCount: s.pickCount + 1,
    returns: s.returns,
    lastPicks: [...s.lastPicks.filter((p) => p.word !== word), { word, at: s.pickCount }],
  };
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
  return {
    pickCount: s.pickCount,
    returns: [...kept, { word, atPick: s.pickCount + gap }],
    lastPicks: s.lastPicks,
  };
}

/** A word was answered correctly: clear its return. */
export function afterCorrect(s: SrsSession, word: string): SrsSession {
  return {
    pickCount: s.pickCount,
    returns: s.returns.filter((r) => r.word !== word),
    lastPicks: s.lastPicks,
  };
}

/**
 * The index of the latest pick of `word`. A word that was not picked yet in
 * this session counts as if it had been picked just before the session, in
 * pack order: the word at pool position `i` of `n` gets `i - n`, a value from
 * -n to -1. So no two words ever share a last-pick index.
 */
function lastPickIndex(s: SrsSession, word: string, poolIndex: number, poolSize: number): number {
  const entry = s.lastPicks.find((p) => p.word === word);
  return entry !== undefined ? entry.at : poolIndex - poolSize;
}

/**
 * The word that the fairness rule requires next, or `null`.
 *
 * A word is overdue when its age (`pickCount - lastPick`) is at least K, that
 * is, it was not chosen in the previous K - 1 picks. The overdue word with the
 * oldest last pick is returned (ties by pack order). The `last` word is never
 * returned. Pure; reads no clock and no random source.
 */
export function overdueWord(
  words: readonly string[],
  session: SrsSession,
  last: string | null,
): string | null {
  const pool = [...new Set(words)];
  const limit = fairnessWindow(pool.length);
  let found: string | null = null;
  let foundAge = limit - 1;
  for (let i = 0; i < pool.length; i++) {
    const w = pool[i];
    if (w === undefined || w === last) continue;
    const age = session.pickCount - lastPickIndex(session, w, i, pool.length);
    if (age > foundAge) {
      found = w;
      foundAge = age;
    }
  }
  return found;
}

/**
 * Choose the next word of a pack, or `null` for an empty pack.
 *
 * Order of preference: (0) fairness: a word that was not chosen in the last
 * K - 1 picks, (a) a due in-session return, (b) a card due by the clock,
 * (c) a never-seen word, (d) the card that is due soonest.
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

  // 3. (0) Fairness: the oldest overdue word comes before everything else.
  const overdue = overdueWord(pool, session, last);
  if (overdue !== null) return overdue;

  // 3b. (a) Due in-session returns: lowest atPick, ties by pack order.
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
