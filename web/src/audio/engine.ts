/**
 * engine.ts — AudioEngine
 *
 * Central audio controller for Spellbound.
 *
 * Design decisions:
 *  - The AudioContext factory is injected at construction time so the engine
 *    is fully testable in Node (no real browser APIs needed in tests).
 *  - SFX are synthesised by the recipes in sfx.ts — no binary SFX assets.
 *  - Word and letter audio are MP3s served from /audio/words/ and
 *    /audio/letters/.  Paths are resolved via word-manifest.ts.
 *  - Quiet mode suppresses SFX only.  Word / letter TTS is never muted
 *    (REQ-2.5, REQ-5.1).
 *  - Missing or failed audio NEVER throws; errors go to onError if set.
 *  - A lazy default singleton (getDefaultEngine) is provided for the app.
 *    It creates the AudioContext on first use and resumes it on the first
 *    user gesture.
 */

import { letterAudioUrl, wordAudioUrl } from './word-manifest.js';
import { SFX_RECIPES, type MinimalAudioContext, type SfxName } from './sfx.js';
import { hasSpeechVoice, speakWithFallback } from './speech-fallback.js';
import type { WordEntry } from '../../../shared/types/index.js';

// ---------------------------------------------------------------------------
// Minimal interfaces for dependency injection
// ---------------------------------------------------------------------------

/**
 * Subset of AudioContext that AudioEngine actually needs.
 * Using a narrow interface lets the test suite pass a plain object fake.
 */
export interface AudioContextLike extends MinimalAudioContext {
  readonly state: AudioContextState;
  resume(): Promise<void>;
  decodeAudioData(buffer: ArrayBuffer): Promise<AudioBuffer>;
}

/**
 * Minimal AudioBuffer substitute.
 * Tests can return `{ duration: 0 }` without implementing the full interface.
 */
export interface AudioBufferLike {
  readonly duration: number;
}

/** Minimal AudioBufferSourceNode substitute used by tests. */
export interface AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null;
  connect(destination: AudioDestinationNode): void;
  start(when?: number): void;
}

/**
 * Wider AudioContext-like that supports buffer sources (for playing MP3s).
 */
export interface FullAudioContextLike extends AudioContextLike {
  createBufferSource(): AudioBufferSourceNodeLike;
}

// ---------------------------------------------------------------------------
// AudioEngine
// ---------------------------------------------------------------------------

export class AudioEngine {
  /** If set, called whenever a non-fatal audio error occurs. */
  onError: ((err: unknown) => void) | undefined = undefined;

  readonly #contextFactory: () => FullAudioContextLike;
  #ctx: FullAudioContextLike | null = null;

  /** Whether quiet mode is active.  SFX are suppressed; TTS is not. */
  #quiet = false;

  /**
   * Pre-fetched audio buffers, keyed by URL.
   * Populated by preload() or lazily by playWord/playLetter.
   */
  readonly #bufferCache = new Map<string, AudioBufferLike>();

  /**
   * An optional fetch override — injected in tests to avoid real HTTP.
   * Defaults to the global fetch when not provided.
   */
  readonly #fetchFn: (url: string) => Promise<ArrayBuffer>;

  /**
   * Sleep function — injectable for tests to skip 400 ms gaps.
   * Exposed as a non-private property so tests can override it on the instance.
   */
  _sleepFn: (ms: number) => Promise<void> = defaultSleep;

  constructor(
    contextFactory: () => FullAudioContextLike,
    fetchFn?: (url: string) => Promise<ArrayBuffer>,
  ) {
    this.#contextFactory = contextFactory;
    this.#fetchFn = fetchFn ?? defaultFetch;
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /**
   * Synthesise a sound effect.
   * No-ops when quiet mode is active (REQ-2.5, REQ-5.1).
   */
  play(name: SfxName): void {
    if (this.#quiet) return;
    // Guard for noUncheckedIndexedAccess — SfxName is exhaustive but TS still
    // widens the Record lookup to T | undefined when the flag is on.
    const recipe: ((ctx: MinimalAudioContext) => void) | undefined = SFX_RECIPES[name];
    if (recipe === undefined) return;
    const ctx = this.#getContext();
    recipe(ctx);
  }

  /**
   * Fetch and play the TTS audio for a word.
   *
   * Returns `true` if the MP3 was fetched and played successfully.
   * Returns `false` if the fetch or decode failed (onError still fires).
   * Never throws; quiet mode does NOT suppress this (REQ-5.1).
   */
  async playWord(word: string): Promise<boolean> {
    const url = wordAudioUrl(word);
    return this.#playUrl(url);
  }

  /**
   * Speak one word entry (SNAP-6.10).
   *  - With `audioUrl`: play that file; if it fails, use the browser voice.
   *  - Without `audioUrl` (custom words): use the browser voice directly; no
   *    guessed URL is fetched.
   * Returns which path produced sound ('audio' | 'speech' | 'none').
   * Never throws; quiet mode does NOT suppress this.
   */
  async speakEntry(entry: WordEntry): Promise<'audio' | 'speech' | 'none'> {
    try {
      if (entry.audioUrl !== undefined && (await this.#playUrl(entry.audioUrl))) return 'audio';
      if (!hasSpeechVoice()) return 'none';
      await speakWithFallback(entry.word);
      return 'speech';
    } catch (err) {
      this.#reportError(err);
      return 'none';
    }
  }

  /**
   * Fetch and play the TTS audio for a single letter.
   *
   * Returns `true` if the MP3 was fetched and played successfully.
   * Returns `false` if the fetch or decode failed (onError still fires).
   * Never throws; quiet mode does NOT suppress this.
   */
  async playLetter(letter: string): Promise<boolean> {
    const url = letterAudioUrl(letter);
    return this.#playUrl(url);
  }

  /**
   * Play each letter of `word` individually with 400 ms gaps between letters.
   * Used by Say It mode and the Replay button (REQ-1.4, REQ-8.1, REQ-8.3).
   *
   * When a letter MP3 is missing or fails, `speakWithFallback` is used for
   * that letter so Say It mode is never silent (REQ-1.4).
   * Quiet mode does NOT suppress letter audio — only SFX is muted.
   *
   * @param word   Word to spell out (e.g. "cat" → C … A … T).
   * @param gapMs  Pause between letters in ms (default 400 — REQ-1.4).
   *               Injected in tests via `_sleepFn` override.
   */
  async playLetterSequence(word: string, gapMs = 400): Promise<void> {
    const letters = word.split('');
    for (let i = 0; i < letters.length; i++) {
      const letter = letters[i] as string;
      const played = await this.playLetter(letter);
      if (!played) {
        await speakWithFallback(letter.toUpperCase());
      }
      if (i < letters.length - 1) {
        await this._sleepFn(gapMs);
      }
    }
  }

  /** Enable or disable quiet mode. */
  setQuiet(on: boolean): void {
    this.#quiet = on;
  }

  /** Whether quiet mode is currently active. */
  get isQuiet(): boolean {
    return this.#quiet;
  }

  /**
   * Pre-fetch a map of { [name]: url } into the buffer cache.
   * Failures for individual URLs are reported via onError; the rest
   * of the manifest still loads.
   */
  async preload(manifest: Record<string, string>): Promise<void> {
    await Promise.all(
      Object.values(manifest).map(async (url) => {
        try {
          await this.#fetchAndCacheUrl(url);
        } catch (err) {
          this.#reportError(err);
        }
      }),
    );
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  #getContext(): FullAudioContextLike {
    if (!this.#ctx) {
      this.#ctx = this.#contextFactory();
    }
    // Resume a suspended context (browser autoplay policy).
    if (this.#ctx.state === 'suspended') {
      // Fire-and-forget: resumption is async but we can't await here.
      void this.#ctx.resume();
    }
    return this.#ctx;
  }

  /** Play audio from a URL; returns true on success, false on any failure. */
  async #playUrl(url: string): Promise<boolean> {
    try {
      const buffer = await this.#fetchAndCacheUrl(url);
      const ctx = this.#getContext();
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(ctx.currentTime);
      return true;
    } catch (err) {
      this.#reportError(err);
      return false;
    }
  }

  /** Fetch a URL's ArrayBuffer, decode it, and cache the result. */
  async #fetchAndCacheUrl(url: string): Promise<AudioBufferLike> {
    const cached = this.#bufferCache.get(url);
    if (cached !== undefined) return cached;

    const arrayBuffer = await this.#fetchFn(url);
    const ctx = this.#getContext();
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    this.#bufferCache.set(url, decoded);
    return decoded;
  }

  #reportError(err: unknown): void {
    if (this.onError !== undefined) {
      this.onError(err);
    }
    // Otherwise silently swallow — never throw to callers.
  }
}

// ---------------------------------------------------------------------------
// Default fetch helper (uses global fetch in browser)
// ---------------------------------------------------------------------------

async function defaultFetch(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Audio fetch failed: ${response.status.toString()} ${url}`);
  }
  return response.arrayBuffer();
}

// ---------------------------------------------------------------------------
// Default sleep helper
// ---------------------------------------------------------------------------

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Lazy default singleton for app use
// ---------------------------------------------------------------------------

let _defaultEngine: AudioEngine | null = null;

/**
 * Returns the shared AudioEngine for the app.
 *
 * Creates the engine (and its AudioContext) on first call.
 * The AudioContext is constructed lazily inside the factory so that browsers
 * don't complain about AudioContext creation before a user gesture — the
 * engine itself is safe to create at module import time.
 *
 * On the first call that actually plays audio, the engine will also call
 * ctx.resume() if the context is in the "suspended" state (typical after
 * browser autoplay policy blocks it until a user gesture).
 */
export function getDefaultEngine(): AudioEngine {
  if (_defaultEngine === null) {
    _defaultEngine = new AudioEngine(
      () => new AudioContext() as unknown as FullAudioContextLike,
    );
  }
  return _defaultEngine;
}

/**
 * Replace the default singleton — useful in tests and Storybook.
 * Pass `null` to reset to "not yet created".
 */
export function setDefaultEngine(engine: AudioEngine | null): void {
  _defaultEngine = engine;
}
