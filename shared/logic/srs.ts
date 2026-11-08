/**
 * Spaced-repetition scheduling module for Spellbound.
 *
 * Implements a simplified SM-2 algorithm for scheduling the next review of a word.
 * Pure functions; no I/O, no side effects, no DOM references.
 */

import type { SrsCard } from '../types/index.js';

/** Milliseconds in one day. */
export const DAY_MS = 24 * 60 * 60 * 1000;

/** Minimum ease factor (SM-2 lower bound). */
export const MIN_EASE = 1.3;

/** Maximum ease factor (SM-2 upper bound). */
export const MAX_EASE = 2.5;

/**
 * Round an ease factor to 2 decimals. Idempotent. Used by the schedulers and
 * by `classifyCard`, so float noise (2.0999999999999996) never changes a label.
 */
export function roundEase(x: number): number {
  return Math.round(x * 100) / 100;
}

function clampEase(x: number): number {
  return Math.min(MAX_EASE, Math.max(MIN_EASE, x));
}

/**
 * Schedule a card after a correct answer.
 *
 * - `newInterval = max(1, round(intervalDays * easeFactor))`
 * - `easeFactor` increases by 0.1, rounded to 2 decimals, capped at MAX_EASE
 * - `streak` increments by 1
 * - `dueAt = now + newInterval * DAY_MS`
 */
export function scheduleCorrect(card: SrsCard, now: number): SrsCard {
  const newEase = clampEase(roundEase(card.easeFactor + 0.1));
  const newInterval = Math.max(1, Math.round(card.intervalDays * card.easeFactor));

  return {
    ...card,
    intervalDays: newInterval,
    easeFactor: newEase,
    streak: card.streak + 1,
    dueAt: now + newInterval * DAY_MS,
  };
}

/**
 * Schedule a card after an incorrect answer.
 *
 * - `newInterval = 1` (reset to the shortest bucket)
 * - `easeFactor = max(MIN_EASE, easeFactor - 0.2)`, rounded to 2 decimals
 * - `streak = 0`
 * - `dueAt = now + DAY_MS`
 */
export function scheduleIncorrect(card: SrsCard, now: number): SrsCard {
  const newEase = clampEase(roundEase(card.easeFactor - 0.2));

  return {
    ...card,
    intervalDays: 1,
    easeFactor: newEase,
    streak: 0,
    dueAt: now + DAY_MS,
  };
}
