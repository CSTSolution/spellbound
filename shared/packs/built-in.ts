/**
 * built-in.ts — Built-in word packs for Spellbound.
 *
 * Pure data; no I/O, no side effects, no DOM or web imports.
 * Consumed by:
 *   - web/src/lib/packs.ts  (re-exports for the frontend)
 *   - server/ routes that need pack metadata
 *
 * Audio URL rule:
 *   Every built-in word entry carries a pre-computed audioUrl produced by
 *   packWordAudioUrl(). The formula is intentionally defined here so that
 *   server code and tests can verify URLs without importing web/ modules.
 *   web/src/audio/word-manifest.ts uses the identical formula.
 *
 * Spelling policy:
 *   - American English is canonical (the `word` field).
 *   - British spelling is listed as the first `alternative` wherever it differs.
 *   - No proper nouns, no brand names.
 *   - All strings are lowercase.
 *
 * Refs: REQ-10.1, REQ-10.2, REQ-10.3, REQ-10.4.
 */

import type { WordEntry, WordPack } from '../types/index.js';

// ---------------------------------------------------------------------------
// Audio URL rule (duplicated formula from web/src/audio/word-manifest.ts)
// ---------------------------------------------------------------------------

/**
 * Returns the pre-bundled audio URL for a word.
 * Formula: /audio/words/<lowercase-word>.mp3
 *
 * This is the single source of truth for the URL shape in shared/.
 * web/src/audio/word-manifest.ts exports an identical wordAudioUrl() so
 * the web layer never needs to import from shared/packs/.
 */
export function packWordAudioUrl(word: string): string {
  return `/audio/words/${word.toLowerCase()}.mp3`;
}

// ---------------------------------------------------------------------------
// Helper: build a WordEntry with a pre-computed audioUrl
// ---------------------------------------------------------------------------

function w(word: string, alternatives?: string[]): WordEntry {
  const entry: WordEntry = {
    word,
    audioUrl: packWordAudioUrl(word),
  };
  if (alternatives !== undefined && alternatives.length > 0) {
    entry.alternatives = alternatives;
  }
  return entry;
}

// ---------------------------------------------------------------------------
// Level 1 — Ages 6–7
// CVC words, simple blends, and high-frequency sight words
// ---------------------------------------------------------------------------

const LEVEL_1_WORDS: WordEntry[] = [
  w('cat'),
  w('dog'),
  w('big'),
  w('run'),
  w('hop'),
  w('red'),
  w('cup'),
  w('map'),
  w('bed'),
  w('sun'),
  w('the'),
  w('and'),
  w('can'),
  w('see'),
  w('get'),
  w('put'),
  w('him'),
  w('his'),
  w('she'),
  w('was'),
];

// ---------------------------------------------------------------------------
// Level 2 — Ages 7–8
// Initial blends, digraphs, and common sight words
// ---------------------------------------------------------------------------

const LEVEL_2_WORDS: WordEntry[] = [
  w('ship'),
  w('chip'),
  w('when'),
  w('then'),
  w('that'),
  w('with'),
  w('from'),
  w('they'),
  w('stop'),
  w('step'),
  w('flag'),
  w('clap'),
  w('grin'),
  w('plan'),
  w('slip'),
  w('snap'),
  w('glad'),
  w('drop'),
  w('frog'),
  w('sled'),
];

// ---------------------------------------------------------------------------
// Level 3 — Ages 8–9
// Vowel teams, -ing/-ed inflections, two-syllable words
// ---------------------------------------------------------------------------

const LEVEL_3_WORDS: WordEntry[] = [
  w('rain'),
  w('boat'),
  w('sweet'),
  w('sleep'),
  w('green'),
  w('beach'),
  w('teach'),
  w('light'),
  w('night'),
  w('snail'),
  w('running'),
  w('jumped'),
  w('playing'),
  w('smiled'),
  w('basket'),
  w('garden'),
  w('middle'),
  w('butter'),
  w('number'),
  w('winter'),
];

// ---------------------------------------------------------------------------
// Level 4 — Ages 9–10
// Multi-syllable words and commonly misspelt words
// American canonical; British alternatives where applicable
// ---------------------------------------------------------------------------

const LEVEL_4_WORDS: WordEntry[] = [
  w('color', ['colour']),
  w('favorite', ['favourite']),
  w('neighbor', ['neighbour']),
  w('honor', ['honour']),
  w('gray', ['grey']),
  w('jewelry', ['jewellery']),
  w('center', ['centre']),
  w('theater', ['theatre']),
  w('traveling', ['travelling']),
  w('canceled', ['cancelled']),
  w('necessary'),
  w('separate'),
  w('definitely'),
  w('believe'),
  w('receive'),
  w('weird'),
  w('beautiful'),
  w('different'),
  w('calendar'),
  w('tomorrow'),
];

// ---------------------------------------------------------------------------
// Halloween pack — kid-friendly only; nothing gory or frightening
// ---------------------------------------------------------------------------

const HALLOWEEN_WORDS: WordEntry[] = [
  w('pumpkin'),
  w('ghost'),
  w('witch'),
  w('broom'),
  w('candy'),
  w('costume'),
  w('spider'),
  w('moon'),
  w('cauldron'),
  w('potion'),
  w('trick'),
  w('treat'),
  w('magic'),
  w('lantern'),
  w('cobweb'),
  w('bat'),
  w('owl'),
  w('shadow'),
  w('mystery'),
  w('spooky'),
];

// ---------------------------------------------------------------------------
// Exported packs
// ---------------------------------------------------------------------------

/**
 * All five built-in word packs, in display order.
 * IDs are stable — do not rename them (used in SRS IndexedDB records).
 *
 * REQ-10.2: Level 1, Level 2, Level 3, Level 4, Halloween.
 */
export const BUILT_IN_PACKS: WordPack[] = [
  {
    id: 'level-1',
    title: 'Level 1 · Ages 6–7',
    ageRange: { min: 6, max: 7 },
    words: LEVEL_1_WORDS,
  },
  {
    id: 'level-2',
    title: 'Level 2 · Ages 7–8',
    ageRange: { min: 7, max: 8 },
    words: LEVEL_2_WORDS,
  },
  {
    id: 'level-3',
    title: 'Level 3 · Ages 8–9',
    ageRange: { min: 8, max: 9 },
    words: LEVEL_3_WORDS,
  },
  {
    id: 'level-4',
    title: 'Level 4 · Ages 9–10',
    ageRange: { min: 9, max: 10 },
    words: LEVEL_4_WORDS,
  },
  {
    id: 'halloween',
    title: 'Halloween',
    ageRange: { min: 6, max: 10 },
    words: HALLOWEEN_WORDS,
  },
];
