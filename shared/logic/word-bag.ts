/**
 * word-bag.ts — A shuffled bag of words for Mystery Word.
 *
 * Every distinct word of the pack is drawn once before any word is drawn
 * again. When a bag is used up the next one is a new shuffle, and its first
 * word is never the word drawn last (when the pack has 2 or more words).
 *
 * Pure: the random source is passed in. This file never calls Math.random.
 * It does not look at letters; the caller passes only words that can be played
 * (words with at least one letter).
 *
 * Refs: MYST-9.1 to MYST-9.7.
 */

export type WordBag = {
  /** Distinct words (case-insensitive), pack order, first spelling kept. */
  readonly words: readonly string[];
  /** Words still to draw from the current shuffle. */
  readonly queue: readonly string[];
  /** The word drawn last. */
  readonly last: string | null;
};

/** A random value that is not a finite number in [0, 1) counts as 0 (MYST-9.7). */
function cleanRandom(random: () => number): number {
  const r = random();
  return typeof r === 'number' && Number.isFinite(r) && r >= 0 && r < 1 ? r : 0;
}

/** Make a bag. The first draw makes the first shuffle. */
export function createBag(words: readonly string[]): WordBag {
  const seen = new Set<string>();
  const distinct: string[] = [];
  for (const w of words) {
    const key = w.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    distinct.push(w);
  }
  return { words: distinct, queue: [], last: null };
}

/** Fisher–Yates shuffle with the injected random source. */
function shuffle(words: readonly string[], random: () => number): string[] {
  const out = [...words];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(cleanRandom(random) * (i + 1));
    const a = out[i];
    const b = out[j];
    if (a === undefined || b === undefined) continue;
    out[i] = b;
    out[j] = a;
  }
  return out;
}

/**
 * Draw the next word. An empty bag gives `null` and the same bag.
 * A pack with one word gives that word every time.
 */
export function drawWord(bag: WordBag, random: () => number): { bag: WordBag; word: string | null } {
  if (bag.words.length === 0) return { bag, word: null };

  let queue = bag.queue;
  if (queue.length === 0) {
    const next = shuffle(bag.words, random);
    const first = next[0];
    const lastIndex = next.length - 1;
    if (bag.words.length >= 2 && first !== undefined && first === bag.last) {
      const tail = next[lastIndex];
      if (tail !== undefined) {
        next[0] = tail;
        next[lastIndex] = first;
      }
    }
    queue = next;
  }

  const [word, ...rest] = queue;
  if (word === undefined) return { bag, word: null };
  return { bag: { words: bag.words, queue: rest, last: word }, word };
}
