/**
 * round-audio.ts — The voice side of the Spell and Say It rounds.
 *
 * The round reducer still emits `speakWord` (Spell) or `spellLetters`
 * (Say It) on every START. These two handlers run those effects, and are the
 * one place that decides whether the voice may start by itself:
 *
 *  - quiet mode on: nothing is played or spoken, and the promise resolves at
 *    once, so the round store dispatches AUDIO_DONE and the round goes
 *    straight to typing. Nothing waits for an audio event.
 *  - quiet mode off: exactly what `main.ts` did before: a built-in word plays
 *    its recording (browser voice if it fails), a custom word asks /api/say
 *    first, Say It plays the letter sequence.
 *
 * A voice the child asks for (Replay, Space) does not come through here, so
 * quiet mode never stops it. `isQuiet` is read when the effect runs, the same
 * way `createMysteryAudio` reads it.
 *
 * Nothing here throws or rejects (the engine does not).
 *
 * Refs: quiet-autoplay QA-1, QA-2, QA-7; steering design.md sound rules.
 */

import type { AudioEngine } from '../audio/engine.js';
import type { EffectHandlers } from '../store/round.js';
import type { WordEntry } from '../../../shared/types/index.js';

export type RoundAudioDeps = {
  engine: Pick<AudioEngine, 'speakEntry' | 'playLetterSequence'>;
  isQuiet: () => boolean;
  /** The target of the round now, so a built-in word plays its recording. */
  getTarget: () => WordEntry | null;
};

export type RoundAudio = Pick<EffectHandlers, 'speakWord' | 'spellLetters'>;

export function createRoundAudio(deps: RoundAudioDeps): RoundAudio {
  const { engine, isQuiet, getTarget } = deps;

  async function speakWord(word: string): Promise<void> {
    if (isQuiet()) return;
    // Built-in words play their pre-voiced MP3 (speech if it fails); custom
    // words that are say words ask /api/say first, with the browser voice as
    // the fallback (SNAP-6.10, VOICE-9). A round that moved on drops the result.
    const target = getTarget();
    await engine.speakEntry(target !== null && target.word === word ? target : { word }, {
      isCurrent: () => getTarget()?.word === word,
    });
  }

  async function spellLetters(word: string): Promise<void> {
    if (isQuiet()) return;
    // Each letter with 400 ms gaps (REQ-1.4); a missing clip uses the browser
    // voice, so Say It is never silent when quiet mode is off.
    await engine.playLetterSequence(word);
  }

  return { speakWord, spellLetters };
}
