/**
 * speech-fallback.ts — Web Speech API fallback for word / letter TTS.
 *
 * When a word or letter MP3 is missing or fails to fetch, the AudioEngine
 * can call `speakWithFallback` (or `speakLettersWithFallback` for letter-by-
 * letter playback) to produce speech via the browser's built-in TTS.
 *
 * Design decisions:
 *  - Everything is done through the `SpeechSynthesisLike` interface so tests
 *    can inject a fake without a real browser.
 *  - If `speechSynthesis` is unavailable the promises resolve immediately
 *    (silent failure — never throws, never rejects unless the engine fires
 *    `onerror`).
 *  - Rate ≈ 0.8 gives clearer pronunciation for young / EFL learners.
 *  - Letter gap (Say It mode): 400 ms between each spoken letter (REQ-1.4).
 */

// ---------------------------------------------------------------------------
// Narrow interface — testable without a real browser
// ---------------------------------------------------------------------------

export interface UtteranceLike {
  lang: string;
  rate: number;
  onend: (() => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface SpeechSynthesisLike {
  speak(utterance: UtteranceLike): void;
  cancel(): void;
}

// ---------------------------------------------------------------------------
// Default: resolve immediately if Web Speech API unavailable
// ---------------------------------------------------------------------------

function getSynth(): SpeechSynthesisLike | null {
  // globalThis.speechSynthesis is undefined in Node / test environments
  // unless explicitly injected via the module-level override.
  if (_synthOverride !== null) return _synthOverride;
  if (typeof globalThis !== 'undefined' && 'speechSynthesis' in globalThis) {
    const s: unknown = (globalThis as { speechSynthesis?: unknown }).speechSynthesis;
    if (typeof s === 'object' && s !== null && typeof (s as { speak?: unknown }).speak === 'function') {
      return s as SpeechSynthesisLike;
    }
  }
  return null;
}

/** Module-level override for tests. Call `setSpeechSynthOverride(fake)`. */
let _synthOverride: SpeechSynthesisLike | null = null;

/** Whether a browser voice API exists (SNAP-6.10). Never throws. */
export function hasSpeechVoice(): boolean {
  try {
    return getSynth() !== null;
  } catch {
    return false;
  }
}

/**
 * Stop the browser voice that is speaking, and drop what is queued
 * (quiet-autoplay QA-5.1). The cancelled utterance fires `onend` or `onerror`,
 * which resolves its `speakWithFallback` promise. Never throws.
 */
export function cancelSpeech(): void {
  try {
    getSynth()?.cancel();
  } catch {
    // A broken or blocked voice API is silent already.
  }
}

/** Inject a fake SpeechSynthesis implementation (for tests). */
export function setSpeechSynthOverride(synth: SpeechSynthesisLike | null): void {
  _synthOverride = synth;
}

// ---------------------------------------------------------------------------
// Factory for utterances — overridable in tests
// ---------------------------------------------------------------------------

export type UtteranceFactory = (text: string) => UtteranceLike;

let _utteranceFactory: UtteranceFactory = (text: string): UtteranceLike => {
  // In a real browser `SpeechSynthesisUtterance` exists on globalThis.
  // In test environments we fall back to a plain object.
  if (typeof globalThis !== 'undefined' && 'SpeechSynthesisUtterance' in globalThis) {
    return new (globalThis as unknown as { SpeechSynthesisUtterance: new (t: string) => UtteranceLike }).SpeechSynthesisUtterance(text);
  }
  return { lang: 'en-US', rate: 0.8, onend: null, onerror: null };
};

/** Override the utterance factory (for tests). */
export function setUtteranceFactory(factory: UtteranceFactory): void {
  _utteranceFactory = factory;
}

// ---------------------------------------------------------------------------
// Core: speak a single piece of text
// ---------------------------------------------------------------------------

/**
 * Speak `text` using the Web Speech API.
 * Resolves when speech ends, or immediately if unavailable.
 * Never rejects.
 *
 * @param text    The text to speak.
 * @param rate    Speech rate (default 0.8 — slow and clear for children).
 */
export function speakWithFallback(text: string, rate = 0.8): Promise<void> {
  const synth = getSynth();
  if (synth === null) return Promise.resolve();

  return new Promise<void>((resolve) => {
    try {
      const utterance = _utteranceFactory(text);
      utterance.lang = 'en-US';
      utterance.rate = rate;
      utterance.onend = (): void => { resolve(); };
      utterance.onerror = (): void => { resolve(); }; // resolve, don't reject
      synth.speak(utterance);
    } catch {
      // A broken or blocked voice API must never break a round (SNAP-6.10).
      resolve();
    }
  });
}

// ---------------------------------------------------------------------------
// Letter-by-letter mode (Say It, REQ-1.4)
// ---------------------------------------------------------------------------

/**
 * Speak each letter of `word` individually, with `gapMs` milliseconds
 * between letters.
 *
 * Resolves when the last letter finishes speaking.
 * Never rejects.
 *
 * @param word    Word to spell out (e.g. "cat" → C … A … T).
 * @param gapMs   Pause between letters in ms (default 400 — REQ-1.4).
 */
export async function speakLettersWithFallback(
  word: string,
  gapMs = 400,
): Promise<void> {
  const letters = word.toUpperCase().split('');
  for (let i = 0; i < letters.length; i++) {
    await speakWithFallback(letters[i] as string);
    if (i < letters.length - 1) {
      await sleep(gapMs);
    }
  }
}

// ---------------------------------------------------------------------------
// Internal helper
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
