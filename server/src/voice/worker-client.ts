/**
 * Calls the loopback voice worker: `GET <base>/synth?word=<word>`.
 *
 * Failures are thrown as `WorkerFailure` with a fixed reason only
 * (`unreachable`, `timeout`, `status`, `bad_audio`). The response text, the
 * URL and any error message are never returned or logged (VOICE-8.2).
 *
 * Refs: VOICE-6.5, VOICE-7.1, VOICE-7.2; design 7.1.
 */

import { MAX_SAY_BYTES } from '../../../shared/logic/mp3.js';
import { parseWorkerUrl } from '../config.js';
import { WorkerFailure, type SynthRun } from './scheduler.js';

/** Read at most `limit` bytes; `null` if the body is longer. */
async function readLimited(response: Response, limit: number): Promise<Uint8Array | null> {
  const body = response.body;
  if (body === null) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** `null` when `baseUrl` is empty or not a loopback `http:` URL. */
export function createWorkerRun(opts: { baseUrl: string; fetch: typeof fetch }): SynthRun | null {
  const base = parseWorkerUrl(opts.baseUrl);
  if (base === '') return null;

  return async (word, signal) => {
    let response: Response;
    try {
      response = await opts.fetch(`${base}/synth?word=${encodeURIComponent(word)}`, {
        method: 'GET',
        redirect: 'error',
        signal,
      });
    } catch {
      throw new WorkerFailure(signal.aborted ? 'timeout' : 'unreachable');
    }
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      throw new WorkerFailure('status');
    }
    let bytes: Uint8Array | null;
    try {
      bytes = await readLimited(response, MAX_SAY_BYTES);
    } catch {
      throw new WorkerFailure(signal.aborted ? 'timeout' : 'unreachable');
    }
    if (bytes === null) throw new WorkerFailure('bad_audio');
    return bytes;
  };
}
