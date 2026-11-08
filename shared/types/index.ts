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

/**
 * A built-in or user-created word pack.
 *
 * Built-in packs are defined in `shared/packs/built-in.ts` and consumed by
 * both the web frontend (via `web/src/lib/packs.ts`) and the server.
 *
 * REQ-10.1, REQ-10.2, REQ-10.3, REQ-10.4.
 */
export type WordPack = {
  /**
   * Stable machine identifier. Built-in pack IDs are:
   * "level-1" | "level-2" | "level-3" | "level-4" | "halloween"
   */
  id: string;
  /** Human-readable title shown in the UI (e.g. "Level 1 · Ages 6–7"). */
  title: string;
  /**
   * Suggested age range for display purposes.
   * e.g. { min: 6, max: 7 }
   */
  ageRange: { min: number; max: number };
  /** The words in this pack. */
  words: WordEntry[];
  /** Where the pack came from. Absent means built-in. */
  kind?: 'built-in' | 'custom';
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
  /** Unix ms of the last miss. Absent or 0 = never missed. */
  lastMissedAt?: number;
  /** Unix ms of the last answer (correct or missed). Absent = unknown (older card). */
  lastSeenAt?: number;
};

/**
 * The game modes the child can choose.
 * Spell and Say It run in the round reducer; Mystery runs in its own reducer
 * (`shared/logic/mystery.ts`) and the round store only remembers the choice.
 */
export type GameMode = 'spell' | 'say-it' | 'mystery';

/** The state of a single round (one word attempt). Managed by the frontend store. */
export type RoundState = {
  /**
   * Current phase in the round state machine.
   *
   * - `idle`            — no active round; waiting for START.
   * - `listening`       — audio is playing; input is blocked.
   * - `typing`          — child is typing; input is accepted.
   * - `feedback-correct`— correct answer confirmed; brief celebration before next START.
   * - `feedback-miss`   — first wrong attempt; brief pause before returning to typing.
   * - `reveal`          — two misses; word is shown; pausing before next START.
   */
  phase:
    | 'idle'
    | 'listening'
    | 'typing'
    | 'feedback-correct'
    | 'feedback-miss'
    | 'reveal';
  /**
   * The word being spelled this round.
   * Only meaningful when phase !== 'idle'.
   */
  target: WordEntry | null;
  /** What the child has typed so far. Always matches /^[a-z]{0,20}$/. */
  attempt: string;
  /** Number of wrong submissions this round. Range: 0 | 1 | 2. */
  misses: 0 | 1 | 2;
  /**
   * The chosen game mode. A round in this store only ever runs 'spell' or
   * 'say-it'; 'mystery' is the choice the toy screen reads at the next round.
   */
  mode: GameMode;
  /**
   * Mode queued by SET_MODE while a round is in progress.
   * Applied at the next START ('mystery' is read by the toy screen instead).
   * null means no pending change (REQ-9.2).
   */
  pendingMode: GameMode | null;
};
