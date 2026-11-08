/**
 * Card store: where the spaced-repetition cards of each pack are kept.
 *
 * This file holds the interface, the loader check (`sanitiseCard`) and the
 * in-memory implementation. The IndexedDB implementation is in
 * `card-store-idb.ts`; the switch between them is in `card-store-fallback.ts`.
 *
 * A stored card holds only `packId`, `word`, numbers and timestamps. No names,
 * no free text, no answers typed by the child.
 */

import type { SrsCard } from '../../../shared/types/index.js';

export type CardStore = {
  /** All cards of one pack, ordered by word. Never rejects on bad records (they are dropped). */
  loadPack(packId: string): Promise<SrsCard[]>;
  /** Save one card, replacing any card with the same (packId, word). */
  saveCard(card: SrsCard): Promise<void>;
  /** Delete all cards of one pack. Other packs stay. */
  deletePack(packId: string): Promise<void>;
};

const MIN_EASE = 1.3;
const MAX_EASE = 2.5;
const MAX_WORD_LENGTH = 40;

function isNonNegativeInteger(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

function isNonNegativeFinite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

/**
 * Check one record read from storage. Returns a clean card with exactly the
 * known fields, or `null` if the record is not a valid card for `packId`.
 * `easeFactor` outside [1.3, 2.5] is clamped. Never throws.
 */
export function sanitiseCard(raw: unknown, packId: string): SrsCard | null {
  try {
    if (typeof raw !== 'object' || raw === null) return null;
    const r = raw as Record<string, unknown>;

    const word = r['word'];
    const intervalDays = r['intervalDays'];
    const easeFactor = r['easeFactor'];
    const dueAt = r['dueAt'];
    const streak = r['streak'];
    const lastMissedAt = r['lastMissedAt'];
    const lastSeenAt = r['lastSeenAt'];

    if (r['packId'] !== packId) return null;
    if (typeof word !== 'string' || word.length < 1 || word.length > MAX_WORD_LENGTH) return null;
    if (!isNonNegativeInteger(intervalDays)) return null;
    if (!isNonNegativeInteger(streak)) return null;
    if (!isNonNegativeFinite(dueAt)) return null;
    if (typeof easeFactor !== 'number' || !Number.isFinite(easeFactor)) return null;

    const card: SrsCard = {
      word,
      packId,
      intervalDays,
      easeFactor: Math.min(MAX_EASE, Math.max(MIN_EASE, easeFactor)),
      dueAt,
      streak,
    };
    if (lastMissedAt !== undefined) {
      if (!isNonNegativeFinite(lastMissedAt)) return null;
      card.lastMissedAt = lastMissedAt;
    }
    if (lastSeenAt !== undefined) {
      if (!isNonNegativeFinite(lastSeenAt)) return null;
      card.lastSeenAt = lastSeenAt;
    }
    return card;
  } catch {
    return null;
  }
}

function compareWords(a: SrsCard, b: SrsCard): number {
  return a.word < b.word ? -1 : a.word > b.word ? 1 : 0;
}

/** In-memory store. Keeps copies and returns cards sorted by word. */
export function createMemoryCardStore(): CardStore {
  const packs = new Map<string, Map<string, SrsCard>>();

  return {
    loadPack(packId) {
      const out: SrsCard[] = [];
      for (const stored of packs.get(packId)?.values() ?? []) {
        const clean = sanitiseCard(stored, packId);
        if (clean !== null) out.push(clean);
      }
      out.sort(compareWords);
      return Promise.resolve(out);
    },
    saveCard(card) {
      let pack = packs.get(card.packId);
      if (pack === undefined) {
        pack = new Map();
        packs.set(card.packId, pack);
      }
      pack.set(card.word, { ...card });
      return Promise.resolve();
    },
    deletePack(packId) {
      packs.delete(packId);
      return Promise.resolve();
    },
  };
}
