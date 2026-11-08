/**
 * Mastery label for a word card.
 *
 * Pure function; no I/O, no clock reads. `now` is always passed in.
 */

import type { SrsCard } from '../types/index.js';
import { DAY_MS, roundEase } from './srs.js';

export type Mastery = 'new' | 'learning' | 'tricky' | 'mastered';

/** A miss in the last this-many days makes a card tricky. */
export const TRICKY_WINDOW_DAYS = 7;
/** An ease factor below this makes a card tricky. */
export const TRICKY_EASE = 2.0;
/** Streak needed (when not tricky) to be mastered. */
export const MASTERED_STREAK = 3;

/** Label a card (or no card). Gives exactly one label for every input. */
export function classifyCard(card: SrsCard | undefined, now: number): Mastery {
  if (card === undefined) return 'new';

  const lastMissedAt = card.lastMissedAt ?? 0;
  // A miss in the future gives a negative difference, so it counts as recent.
  const missedRecently = lastMissedAt > 0 && now - lastMissedAt < TRICKY_WINDOW_DAYS * DAY_MS;
  // The ease is compared rounded to 2 decimals, so float noise in older cards
  // (1.9999999999999998) does not change the label.
  if (missedRecently || roundEase(card.easeFactor) < TRICKY_EASE) return 'tricky';

  if (card.intervalDays === 0) return 'new';
  if (card.streak >= MASTERED_STREAK) return 'mastered';
  return 'learning';
}
