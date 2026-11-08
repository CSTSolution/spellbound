/**
 * Summary of one word pack for the parent view.
 *
 * Pure function; no I/O, no clock reads, no randomness. `now` is passed in.
 * The screen only displays the result (PV-5.2).
 *
 * Refs: PV-2, PV-3, PV-4, PV-5; design 3.1 and 4.4.
 */

import type { SrsCard } from '../types/index.js';
import { classifyCard, type Mastery } from './mastery.js';
import { DAY_MS } from './srs.js';

export const TRICKY_LIST_MAX = 10;
export const WEEK_DAYS = 7;

export type MasteryCounts = Readonly<Record<Mastery, number>>;

export type PackSummary = {
  /** Number of different words in the pack. */
  readonly total: number;
  /** Words per label. The four numbers add up to `total`. */
  readonly counts: MasteryCounts;
  /** Tricky words, most recently missed first, at most TRICKY_LIST_MAX. */
  readonly tricky: readonly string[];
  /** Tricky words not shown: counts.tricky - tricky.length. */
  readonly trickyMore: number;
  /** Different words answered in the last 7 days. */
  readonly practisedThisWeek: number;
};

type TrickyEntry = { readonly word: string; readonly missed: number; readonly index: number };

function finiteOrZero(n: number | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
}

function seenThisWeek(card: SrsCard | undefined, now: number): boolean {
  if (card === undefined) return false;
  const seen = card.lastSeenAt;
  if (typeof seen !== 'number' || !Number.isFinite(seen)) return false;
  return seen <= now && now - seen < WEEK_DAYS * DAY_MS;
}

/**
 * Count the words of a pack by label, list the tricky ones and count the
 * words answered in the last 7 days.
 *
 * Words are counted once (first appearance). For several cards with the same
 * word the last one wins; cards for words not in `words` are ignored.
 * Never changes its arguments.
 */
export function summarisePack(
  words: readonly string[],
  cards: readonly SrsCard[],
  now: number,
): PackSummary {
  const pool = [...new Set(words)];

  const byWord = new Map<string, SrsCard>();
  for (const card of cards) byWord.set(card.word, card);

  const counts: Record<Mastery, number> = { mastered: 0, learning: 0, tricky: 0, new: 0 };
  const trickyEntries: TrickyEntry[] = [];
  let practisedThisWeek = 0;

  pool.forEach((word, index) => {
    const card = byWord.get(word);
    const label = classifyCard(card, now);
    counts[label] += 1;
    if (label === 'tricky') {
      trickyEntries.push({ word, missed: finiteOrZero(card?.lastMissedAt), index });
    }
    if (seenThisWeek(card, now)) practisedThisWeek += 1;
  });

  trickyEntries.sort((a, b) => b.missed - a.missed || a.index - b.index);
  const tricky = trickyEntries.slice(0, TRICKY_LIST_MAX).map((e) => e.word);

  return {
    total: pool.length,
    counts,
    tricky,
    trickyMore: counts.tricky - tricky.length,
    practisedThisWeek,
  };
}
