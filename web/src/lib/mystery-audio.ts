/**
 * mystery-audio.ts — The voice side of Mystery Word.
 *
 *  - speakLetter: the static letter clip, then the browser voice if the clip
 *    did not play (the same as Say It does for one letter). Quiet mode does
 *    not change it: the clip answers the child's own key press (MYST-3.5).
 *  - speakWord: the word at the end of a round. Skipped in quiet mode, where
 *    no voice starts by itself (MYST-8.4); it still resolves so the round can
 *    end.
 *  - hearIt: the whole word on request (Hear it button, Space). Also in quiet
 *    mode: a tap by the child.
 *
 * Nothing here throws or rejects.
 *
 * Refs: MYST-3.2, MYST-3.5, MYST-7.2, MYST-8.2, MYST-8.4.
 */

import type { AudioEngine } from '../audio/engine.js';
import type { WordEntry } from '../../../shared/types/index.js';

export type MysteryAudioDeps = {
  engine: Pick<AudioEngine, 'playLetter' | 'speakEntry'>;
  isQuiet: () => boolean;
  /** The browser voice for a short text (`speakWithFallback`). */
  speakFallback: (text: string) => Promise<void>;
};

export type MysteryAudio = {
  speakLetter: (letter: string) => Promise<void>;
  speakWord: (entry: WordEntry, isCurrent: () => boolean) => Promise<void>;
  hearIt: (entry: WordEntry) => Promise<void>;
};

export function createMysteryAudio(deps: MysteryAudioDeps): MysteryAudio {
  const { engine, isQuiet, speakFallback } = deps;

  async function speakLetter(letter: string): Promise<void> {
    try {
      const played = await engine.playLetter(letter);
      if (!played) await speakFallback(letter.toUpperCase());
    } catch {
      // A letter that cannot be voiced is silent; the round goes on.
    }
  }

  async function speakWord(entry: WordEntry, isCurrent: () => boolean): Promise<void> {
    if (isQuiet()) return;
    try {
      await engine.speakEntry(entry, { isCurrent });
    } catch {
      // A failed voice counts as done (MYST-7.2).
    }
  }

  async function hearIt(entry: WordEntry): Promise<void> {
    try {
      await engine.speakEntry(entry);
    } catch {
      // Silent on failure.
    }
  }

  return { speakLetter, speakWord, hearIt };
}
