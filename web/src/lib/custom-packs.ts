/**
 * custom-packs.ts — parent-made word packs, stored on the device only.
 *
 * Pure helpers (`parseStoredPacks`, `savePack`, `deletePack`,
 * `buildCustomPack`) plus a small in-memory store that persists through
 * `safe-storage`. Nothing here talks to the network (SNAP-6.2).
 *
 * Stored data is untrusted: `parseStoredPacks` never throws and keeps only
 * packs and words that pass the type guards (SNAP-6.7). Entries are rebuilt
 * from the word, so stored `audioUrl` or `alternatives` are ignored.
 *
 * Refs: SNAP-6.1, SNAP-6.2, SNAP-6.4 to SNAP-6.9; design 4.2, 4.4.
 * Property: P-STO-2.
 */

import type { WordEntry, WordPack } from '../../../shared/types/index.js';
import { isCleanWord } from '../../../shared/logic/word-clean.js';
import { MAX_WORDS } from '../../../shared/logic/word-list.js';
import type { SafeStorage } from './safe-storage.js';

export const STORAGE_KEY = 'spellbound-custom-packs';
export const MAX_PACKS = 20;
export const MAX_TITLE = 30;
export const DEFAULT_TITLE = 'My list';
export const CUSTOM_ID_RE = /^custom-[0-9a-f]{12}$/;

/** Longest stored text we try to parse (20 packs × 40 words is far smaller). */
const MAX_STORED_CHARS = 200_000;

/** A word entry for a custom word. Letters-only alternative for `'` and `-` (SNAP-6.4). */
export function customEntry(word: string): WordEntry {
  const lettersOnly = word.replace(/['-]/g, '');
  return lettersOnly !== word && lettersOnly.length > 0 ? { word, alternatives: [lettersOnly] } : { word };
}

/** Trim and check a title. Returns null if it is not 1..30 characters. */
export function normaliseTitle(raw: string): string | null {
  const t = raw.replace(/\s+/g, ' ').trim();
  return t.length >= 1 && t.length <= MAX_TITLE ? t : null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parseOnePack(v: unknown): WordPack | null {
  if (!isRecord(v)) return null;
  const id = v['id'];
  const title = v['title'];
  const words = v['words'];
  if (typeof id !== 'string' || !CUSTOM_ID_RE.test(id)) return null;
  if (typeof title !== 'string' || normaliseTitle(title) !== title) return null;
  if (!Array.isArray(words)) return null;

  const seen = new Set<string>();
  const entries: WordEntry[] = [];
  for (const item of words) {
    if (entries.length >= MAX_WORDS) break;
    const w = isRecord(item) ? item['word'] : undefined;
    if (typeof w !== 'string' || !isCleanWord(w) || seen.has(w)) continue;
    seen.add(w);
    entries.push(customEntry(w));
  }
  if (entries.length === 0) return null;
  return { id, title, ageRange: { min: 6, max: 10 }, words: entries, kind: 'custom' };
}

/** Parse untrusted stored text. Never throws. At most 20 packs, 40 words each, unique ids. */
export function parseStoredPacks(raw: string | null): WordPack[] {
  if (raw === null || raw.length > MAX_STORED_CHARS) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: WordPack[] = [];
  const ids = new Set<string>();
  for (const item of parsed) {
    if (out.length >= MAX_PACKS) break;
    const pack = parseOnePack(item);
    if (pack === null || ids.has(pack.id)) continue;
    ids.add(pack.id);
    out.push(pack);
  }
  return out;
}

/** The stored form: only the fields we read back. */
export function serialisePacks(packs: readonly WordPack[]): string {
  return JSON.stringify(
    packs.map((p) => ({ id: p.id, title: p.title, words: p.words.map((e) => ({ word: e.word })) })),
  );
}

export type SaveStatus = 'ok' | 'limit';

/** Add a pack at the end. Refused when 20 packs exist (SNAP-6.8). */
export function savePack(packs: readonly WordPack[], pack: WordPack): { packs: WordPack[]; status: SaveStatus } {
  if (packs.length >= MAX_PACKS) return { packs: [...packs], status: 'limit' };
  return { packs: [...packs, pack], status: 'ok' };
}

/** Remove the pack with this id. Unknown ids change nothing. */
export function deletePack(packs: readonly WordPack[], id: string): WordPack[] {
  return packs.filter((p) => p.id !== id);
}

/** 12 random lowercase hex characters from `random` (values in [0, 1)). */
function randomHex12(random: () => number): string {
  let s = '';
  for (let i = 0; i < 12; i += 1) {
    const r = random();
    const n = Number.isFinite(r) ? Math.min(15, Math.max(0, Math.floor(r * 16))) : 0;
    s += n.toString(16);
  }
  return s;
}

/**
 * Build a custom pack (SNAP-6.1). Words are kept only if clean; duplicates
 * removed; at most 40. Returns null if the title is invalid or no word is left.
 */
export function buildCustomPack(title: string, words: readonly string[], random: () => number): WordPack | null {
  const t = normaliseTitle(title);
  if (t === null) return null;
  const seen = new Set<string>();
  const entries: WordEntry[] = [];
  for (const w of words) {
    if (entries.length >= MAX_WORDS) break;
    if (!isCleanWord(w) || seen.has(w)) continue;
    seen.add(w);
    entries.push(customEntry(w));
  }
  if (entries.length === 0) return null;
  return {
    id: `custom-${randomHex12(random)}`,
    title: t,
    ageRange: { min: 6, max: 10 },
    words: entries,
    kind: 'custom',
  };
}

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

export type StoreSaveResult = 'saved' | 'memory_only' | 'limit';

export type CustomPackStore = {
  list(): WordPack[];
  save(pack: WordPack): StoreSaveResult;
  /** Returns true if the change reached storage (false = kept in memory only). */
  remove(id: string): boolean;
  subscribe(listener: () => void): () => void;
};

export function createCustomPackStore(storage: SafeStorage): CustomPackStore {
  let packs = parseStoredPacks(storage.read(STORAGE_KEY));
  const listeners = new Set<() => void>();

  function notify(): void {
    for (const l of listeners) l();
  }

  return {
    list: () => [...packs],
    save(pack) {
      const r = savePack(packs, pack);
      if (r.status === 'limit') return 'limit';
      packs = r.packs;
      const ok = storage.write(STORAGE_KEY, serialisePacks(packs));
      notify();
      return ok ? 'saved' : 'memory_only';
    },
    remove(id) {
      packs = deletePack(packs, id);
      const ok = storage.write(STORAGE_KEY, serialisePacks(packs));
      notify();
      return ok;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
