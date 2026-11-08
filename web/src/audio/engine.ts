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
 *    /audio/letters/.  Paths are resolved via word-manifest.ts. Every fetched
 *    file must pass `checkSayAudio` before it reaches `decodeAudioData`, so a
 *    dev server's index.html for a missing file falls back to the browser
 *    voice (VOICE-9.10).
 *  - Custom words (no audioUrl) that are say words are voiced by `/api/say`
 *    through an injected fetcher (`setSayFetcher`) and `word-voice.ts`, with a
 *    6 s limit and the browser voice as the fallback. Built-in words and
 *    letters never call it (VOICE-9.3, 9.4). The latest `speakEntry` wins.
 *  - Quiet mode suppresses SFX only.  A voice that the child asks for (replay,
 *    Hear it) is never muted; a voice that the round would start by itself is
 *    skipped by its caller (`lib/round-audio.ts`, `lib/mystery-audio.ts`), see
 *    `.kiro/specs/quiet-autoplay/`.  Switching quiet mode on stops the voice
 *    that is playing (`stopVoice`).
 *  - Missing or failed audio NEVER throws; errors go to onError if set.
 *  - A lazy default singleton (getDefaultEngine) is provided for the app.
 *    It creates the AudioContext on first use and resumes it on the first
 *    user gesture.
 */

import { letterAudioUrl, wordAudioUrl } from './word-manifest.js';
import { SFX_RECIPES, type MinimalAudioContext, type SfxName } from './sfx.js';
import { cancelSpeech, hasSpeechVoice, speakWithFallback } from './speech-fallback.js';
import { voiceCustomWord } from './word-voice.js';
import { checkSayAudio } from '../../../shared/logic/mp3.js';
import { parseSayWord } from '../../../shared/logic/voice-word.js';
import type { WordEntry } from '../../../shared/types/index.js';
import { defaultClock, type Clock } from '../lib/clock.js';

/** Time limit for a `/api/say` clip before the browser voice is used (VOICE-9.2). */
export const SAY_TIMEOUT_MS = 6000;
/** Decoded custom-word buffers kept for replay (design D16). */
export const SAY_BUFFER_LIMIT = 50;

/** Fetches the voice of one custom word. The API client's `fetchSay` fits. */
export type SayFetcher = (
  word: string,
  signal: AbortSignal,
) => Promise<{ kind: 'audio'; bytes: ArrayBuffer } | { kind: 'error' }>;

function sayKey(word: string): string {
  return `say:${word}`;
}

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
  /** Real sources have it; the engine uses it to stop a voice (quiet-autoplay QA-5.1). */
  stop?(when?: number): void;
  /** Real sources have it; the engine forgets a source when it ends. */
  onended?: (() => void) | null;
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

  /** Decoded `/api/say` clips, keyed `say:<word>`, at most SAY_BUFFER_LIMIT (design D16). */
  readonly #sayBuffers = new Map<string, AudioBufferLike>();

  /** Fetches the voice of a custom word; `null` = not wired (browser voice only). */
  #sayFetcher: SayFetcher | null = null;

  /** The offline hint; `null` = never offline (PWA-7.5). */
  #onlineProbe: (() => boolean) | null = null;

  /** Latest-wins token for `speakEntry` (design D17). */
  #speakId = 0;

  /** Sources of the voice that is playing now; `stopVoice` stops them (quiet-autoplay design 6). */
  readonly #voiceSources = new Set<AudioBufferSourceNodeLike>();

  /** Changes on every `stopVoice`; a request that sees a new value ends quietly. */
  #voiceEpoch = 0;

  readonly #clock: Clock;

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
    clock?: Clock,
  ) {
    this.#contextFactory = contextFactory;
    this.#fetchFn = fetchFn ?? defaultFetch;
    this.#clock = clock ?? defaultClock;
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
   * Speak one word entry (SNAP-6.10, VOICE-9).
   *  - With `audioUrl` (built-in): play that file; if it fails, use the
   *    browser voice. Never `/api/say` (VOICE-9.3).
   *  - Without `audioUrl` and a say word, with a say fetcher set: ask
   *    `/api/say` through `voiceCustomWord` (6 s limit), then the browser
   *    voice if that fails. A decoded clip is reused on replay (VOICE-9.7).
   *  - Any other word (apostrophe, hyphen), or no fetcher: the browser voice.
   * The latest call wins: a newer `speakEntry` makes an older one silent
   * (VOICE-9.5, 9.6). `opts.isCurrent` lets the caller drop a result when the
   * round moved on.
   * Returns which path produced sound ('audio' | 'speech' | 'none').
   * Never throws; quiet mode does NOT suppress this.
   */
  async speakEntry(
    entry: WordEntry,
    opts: { isCurrent?: () => boolean } = {},
  ): Promise<'audio' | 'speech' | 'none'> {
    const id = ++this.#speakId;
    const isCurrent = (): boolean => id === this.#speakId && (opts.isCurrent?.() ?? true);
    try {
      if (entry.audioUrl !== undefined) {
        const played = await this.#playUrlGuarded(entry.audioUrl, isCurrent);
        if (played === 'played') return 'audio';
        if (played === 'stale') return 'none';
        return await this.#speakBrowser(entry.word, isCurrent);
      }

      const fetcher = this.#sayFetcher;
      if (fetcher === null || !parseSayWord(entry.word).ok) {
        return await this.#speakBrowser(entry.word, isCurrent);
      }

      const key = sayKey(entry.word);
      const cached = this.#sayBuffers.get(key);
      if (cached !== undefined) {
        if (!isCurrent()) return 'none';
        this.#startBuffer(cached);
        return 'audio';
      }

      const outcome = await voiceCustomWord(entry.word, {
        fetchClip: async (word, signal) => {
          try {
            const result = await fetcher(word, signal);
            return result.kind === 'audio' ? result.bytes : null;
          } catch {
            return null;
          }
        },
        decodeAndPlay: (word, bytes) => this.#decodeAndPlaySay(word, bytes, isCurrent),
        speak: (word) => speakWithFallback(word),
        hasSpeech: hasSpeechVoice,
        isCurrent,
        clock: this.#clock,
        timeoutMs: SAY_TIMEOUT_MS,
        isOffline: this.#onlineProbe ?? undefined,
      });
      return outcome === 'say' ? 'audio' : outcome === 'speech' ? 'speech' : 'none';
    } catch (err) {
      this.#reportError(err);
      return 'none';
    }
  }

  /** Set the `/api/say` fetcher (the API client). `null` = custom words use the browser voice. */
  setSayFetcher(fetcher: SayFetcher | null): void {
    this.#sayFetcher = fetcher;
  }

  /**
   * Set the offline hint (`online.isOffline`). While it returns true, custom
   * words skip `/api/say` and use the browser voice at once. A clip already
   * decoded in this session still replays from its buffer (PWA-7.5).
   */
  setOnlineProbe(probe: (() => boolean) | null): void {
    this.#onlineProbe = probe;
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
    // `stopVoice` changes the epoch; the sequence then ends at its next step.
    const epoch = this.#voiceEpoch;
    const letters = word.split('');
    for (let i = 0; i < letters.length; i++) {
      if (epoch !== this.#voiceEpoch) return;
      const letter = letters[i] as string;
      const played = await this.playLetter(letter);
      if (epoch !== this.#voiceEpoch) return;
      if (!played) {
        await speakWithFallback(letter.toUpperCase());
        if (epoch !== this.#voiceEpoch) return;
      }
      if (i < letters.length - 1) {
        await this._sleepFn(gapMs);
      }
    }
  }

  /** Enable or disable quiet mode. Switching it on stops the voice that is playing. */
  setQuiet(on: boolean): void {
    const switchedOn = on && !this.#quiet;
    this.#quiet = on;
    if (switchedOn) this.stopVoice();
  }

  /**
   * Stop the voice that is playing: clips that were started, the browser
   * voice, the rest of a letter sequence, and any request still loading or
   * waiting for `/api/say` (it will play nothing). Sound effects are not
   * touched. Never throws.
   */
  stopVoice(): void {
    this.#voiceEpoch += 1;
    this.#speakId += 1;
    for (const source of this.#voiceSources) {
      try {
        source.stop?.();
      } catch {
        // A source that already ended may throw; it is silent anyway.
      }
    }
    this.#voiceSources.clear();
    cancelSpeech();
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

  /**
   * Play audio from a URL; returns true on success, false on any failure.
   * A request that `stopVoice` ended while the file loaded also returns true:
   * it was handled, and the caller must not fall back to the browser voice.
   */
  async #playUrl(url: string): Promise<boolean> {
    const epoch = this.#voiceEpoch;
    return (await this.#playUrlGuarded(url, () => epoch === this.#voiceEpoch)) !== 'failed';
  }

  /**
   * Play a URL unless `isCurrent()` turns false after the fetch and decode,
   * so a replaced request never starts a sound.
   */
  async #playUrlGuarded(url: string, isCurrent: () => boolean): Promise<'played' | 'failed' | 'stale'> {
    try {
      const buffer = await this.#fetchAndCacheUrl(url);
      if (!isCurrent()) return 'stale';
      this.#startBuffer(buffer);
      return 'played';
    } catch (err) {
      this.#reportError(err);
      return 'failed';
    }
  }

  #startBuffer(buffer: AudioBufferLike): void {
    const ctx = this.#getContext();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    this.#voiceSources.add(source);
    source.onended = (): void => {
      this.#voiceSources.delete(source);
    };
    source.start(ctx.currentTime);
  }

  /** The browser voice, only for a request that is still current. */
  async #speakBrowser(word: string, isCurrent: () => boolean): Promise<'speech' | 'none'> {
    if (!isCurrent() || !hasSpeechVoice()) return 'none';
    await speakWithFallback(word);
    return 'speech';
  }

  /**
   * Check, decode, remember and start a `/api/say` clip. Returns false (so
   * the caller falls back) when the bytes are not MP3 or cannot be decoded,
   * and when the request is no longer current after the decode.
   */
  async #decodeAndPlaySay(word: string, bytes: ArrayBuffer, isCurrent: () => boolean): Promise<boolean> {
    if (!checkSayAudio(new Uint8Array(bytes))) return false;
    let decoded: AudioBufferLike;
    try {
      decoded = await this.#getContext().decodeAudioData(bytes);
    } catch (err) {
      this.#reportError(err);
      return false;
    }
    this.#rememberSay(sayKey(word), decoded);
    if (!isCurrent()) return false;
    this.#startBuffer(decoded);
    return true;
  }

  /** Keep at most `SAY_BUFFER_LIMIT` decoded custom words; drop the oldest first (design D16). */
  #rememberSay(key: string, buffer: AudioBufferLike): void {
    this.#sayBuffers.delete(key);
    this.#sayBuffers.set(key, buffer);
    while (this.#sayBuffers.size > SAY_BUFFER_LIMIT) {
      const oldest = this.#sayBuffers.keys().next();
      if (oldest.done === true) break;
      this.#sayBuffers.delete(oldest.value);
    }
  }

  /** Fetch a URL's ArrayBuffer, decode it, and cache the result. */
  async #fetchAndCacheUrl(url: string): Promise<AudioBufferLike> {
    const cached = this.#bufferCache.get(url);
    if (cached !== undefined) return cached;

    const arrayBuffer = await this.#fetchFn(url);
    // A dev server may answer a missing file with index.html: never decode it (VOICE-9.10).
    if (!checkSayAudio(new Uint8Array(arrayBuffer))) throw new Error('Audio is not a valid MP3');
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
