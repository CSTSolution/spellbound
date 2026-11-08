/**
 * word-voice.ts — the voice of one custom word: the server clip first, the
 * browser speech voice as the fallback. Pure orchestration; everything with
 * side effects (fetch, decode, speech, timers) is injected, so the fallback
 * order can be tested on a fake clock.
 *
 * Rules (VOICE-9):
 *  - a word that is not a say word never asks the server (9.3);
 *  - the clip is tried first; speech only after a failure, a decode failure
 *    or the time limit (9.2);
 *  - exactly one voice per call, never both and never twice (9.5);
 *  - after the limit the request is aborted and a late clip never plays (9.5);
 *  - if the round moved on (`isCurrent()` false) at any decision point,
 *    nothing is played, not even the speech fallback (9.6);
 *  - the timer is always cleared;
 *  - while the offline hint is set, the clip is not requested at all and no
 *    timer starts (PWA-7.5).
 *
 * Refs: VOICE-9.1, VOICE-9.2, VOICE-9.5, VOICE-9.6, PWA-7.5; design 9.2.
 */

import { parseSayWord } from '../../../shared/logic/voice-word.js';
import type { Clock } from '../lib/clock.js';

export type VoiceOutcome = 'say' | 'speech' | 'none' | 'stale';

export type WordVoiceDeps = {
  /** The clip bytes, or `null` for any failure. Must stop when the signal aborts. */
  fetchClip: (word: string, signal: AbortSignal) => Promise<ArrayBuffer | null>;
  /**
   * Decode and start the clip. `true` = it started playing. It checks
   * `isCurrent()` again after the decode and before it starts the sound.
   */
  decodeAndPlay: (word: string, bytes: ArrayBuffer) => Promise<boolean>;
  /** Browser speech voice. */
  speak: (word: string) => Promise<void>;
  hasSpeech: () => boolean;
  /** False once this request was replaced or the round moved on. */
  isCurrent: () => boolean;
  clock: Clock;
  /** 6000 in the app. */
  timeoutMs: number;
  /**
   * The offline hint (`navigator.onLine === false`). While it returns true the
   * server clip is not requested and no timer starts: the browser voice is
   * used at once (PWA-7.5). Absent = never offline.
   */
  isOffline?: (() => boolean) | undefined;
};

type Fetched = { kind: 'clip'; bytes: ArrayBuffer } | { kind: 'fail' };

export async function voiceCustomWord(word: string, deps: WordVoiceDeps): Promise<VoiceOutcome> {
  // Offline: skip the server clip (no request, no timer) and go to the fallback.
  const offline = deps.isOffline?.() === true;
  if (!offline && parseSayWord(word).ok) {
    const fetched = await fetchWithLimit(word, deps);
    if (fetched.kind === 'clip') {
      if (!deps.isCurrent()) return 'stale';
      let played = false;
      try {
        played = await deps.decodeAndPlay(word, fetched.bytes);
      } catch {
        played = false;
      }
      if (played) return 'say';
    }
  }

  // Fallback: the browser voice, once, and only for a request that is still current.
  if (!deps.isCurrent()) return 'stale';
  if (!deps.hasSpeech()) return 'none';
  try {
    await deps.speak(word);
  } catch {
    // The word is on the LCD and replay stays visible; nothing else to do.
  }
  return 'speech';
}

/** The first of {clip result, time limit} wins; the other is ignored. */
function fetchWithLimit(word: string, deps: WordVoiceDeps): Promise<Fetched> {
  const controller = new AbortController();
  return new Promise<Fetched>((resolve) => {
    let settled = false;
    let timer: unknown = null;
    const settle = (result: Fetched, abort: boolean): void => {
      if (settled) return;
      settled = true;
      if (timer !== null) deps.clock.clearTimeout(timer);
      if (abort) controller.abort();
      resolve(result);
    };
    timer = deps.clock.setTimeout(() => settle({ kind: 'fail' }, true), deps.timeoutMs);
    let pending: Promise<ArrayBuffer | null>;
    try {
      pending = deps.fetchClip(word, controller.signal);
    } catch {
      settle({ kind: 'fail' }, false);
      return;
    }
    pending.then(
      (bytes) => settle(bytes === null ? { kind: 'fail' } : { kind: 'clip', bytes }, false),
      () => settle({ kind: 'fail' }, false),
    );
  });
}
