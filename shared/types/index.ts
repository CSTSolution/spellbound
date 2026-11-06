/**
 * Shared type definitions for Spellbound.
 * Used by both web/ and server/; must have zero runtime dependencies.
 */

/** A single entry in a word pack. */
export type WordEntry = {
  /** Canonical (primary) spelling of the word. */
  word: string;
  /** Accepted alternative spellings (e.g. "colour" as alt for "color"). */
  alternatives?: string[];
  /** Pre-bundled audio path used by built-in packs (e.g. "/audio/words/cat.mp3"). */
  audioUrl?: string;
};

/** The result of grading one attempt. */
export type GradeResult =
  | { outcome: 'correct'; normalised: string }
  | { outcome: 'incorrect'; normalised: string };

/**
 * A spaced-repetition card stored in IndexedDB.
 * Uses a simplified SM-2 algorithm.
 */
export type SrsCard = {
  /** The word being tracked. */
  word: string;
  /** The pack this word belongs to. */
  packId: string;
  /** Number of days until next review. */
  intervalDays: number;
  /** SM-2-like ease multiplier. Range: [1.3, 2.5]. */
  easeFactor: number;
  /** Unix millisecond timestamp when this card is next due. */
  dueAt: number;
  /** Consecutive correct answers (resets to 0 on incorrect). */
  streak: number;
};

/** The state of a single round (one word attempt). Managed by the frontend store. */
export type RoundState = {
  /** The word being spelled this round. */
  target: WordEntry;
  /** What the child has typed so far. */
  attempt: string;
  /** Number of wrong submissions this round. Range: 0 | 1 | 2. */
  misses: 0 | 1 | 2;
  /** Current phase in the round state machine. */
  phase:
    | 'listening'
    | 'typing'
    | 'feedback-correct'
    | 'feedback-miss'
    | 'reveal';
  /** Active game mode. */
  mode: 'spell' | 'say-it';
};
