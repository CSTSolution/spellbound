/**
 * Builds the voice dependencies of the app from config and injected
 * boundaries (fetch, file system, clock, random). Used by `index.ts` with
 * the real ones and by `test-support.ts` with fakes.
 *
 * `scheduler` is `null` when no usable worker URL is configured: cache hits
 * still work, a miss answers 503 (VOICE-7.1).
 */

import type { Config } from '../config.js';
import { createVoiceCache, type VoiceCache, type VoiceFs } from './cache.js';
import { createScheduler, type Clock, type Scheduler, type SynthRun } from './scheduler.js';
import { createSynthCap } from './synth-cap.js';
import { createWorkerRun } from './worker-client.js';

export type VoiceDeps = {
  cache: VoiceCache;
  scheduler: Scheduler | null;
};

export const MAX_QUEUE = 5;
export const QUEUE_WAIT_MS = 10_000;
export const CALL_TIMEOUT_MS = 10_000;

export function createVoiceDeps(opts: {
  config: Config;
  fs: VoiceFs;
  fetch: typeof fetch;
  now: () => number;
  random: (n: number) => Uint8Array;
  clock: Clock;
  /** Test hook: use this worker call instead of the HTTP client. */
  run?: SynthRun | null;
}): VoiceDeps {
  const { config } = opts;
  const cache = createVoiceCache({
    dir: config.voiceCacheDir,
    maxFiles: config.voiceCacheMaxFiles,
    fs: opts.fs,
    random: opts.random,
  });
  const run =
    opts.run !== undefined ? opts.run : createWorkerRun({ baseUrl: config.voiceWorkerUrl, fetch: opts.fetch });
  const cap = createSynthCap(config.voiceDailySynthCap, opts.now);
  const scheduler =
    run === null
      ? null
      : createScheduler({
          run,
          reserveSynth: () => cap.reserve(),
          maxQueue: MAX_QUEUE,
          queueWaitMs: QUEUE_WAIT_MS,
          callTimeoutMs: CALL_TIMEOUT_MS,
          clock: opts.clock,
        });
  return { cache, scheduler };
}
