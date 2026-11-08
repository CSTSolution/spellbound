/**
 * GET /api/say?word=<w>: one spelling word in, MP3 out.
 *
 *   gate (S0..S5) -> cache -> scheduler (join / queue / synth cap) -> worker
 *   -> output check -> cache write -> 200
 *
 * Error bodies come from `errorResponse` only and are fixed:
 * `{"error":"voice_unavailable"}` (503) or `{"error":"unreadable"}` (502); they
 * never name the worker, a URL or a port. The log line never holds the word,
 * the query, the token, the worker URL or any error text (VOICE-8.2); a worker
 * failure is logged as one of four fixed kinds.
 *
 * Refs: VOICE-4 to VOICE-8; design sections 5, 8 and 11.
 */

import type { Hono } from 'hono';
import { checkSayAudio } from '../../../shared/logic/mp3.js';
import type { AppDeps } from '../app.js';
import { deviceKey, ipKey, type GateReject } from '../guards/gate.js';
import { runSayGate } from '../guards/gate-say.js';
import { errorResponse, logRequest } from './reply.js';

const ROUTE = '/api/say';

const AUDIO_HEADERS = {
  'Content-Type': 'audio/mpeg',
  'Cache-Control': 'private, max-age=2592000',
  'X-Content-Type-Options': 'nosniff',
} as const;

function applyStrikes(deps: AppDeps, ip: string, deviceId: Uint8Array | undefined): void {
  const now = deps.now();
  deps.strikes.strike(ipKey(ip), now);
  if (deviceId !== undefined) deps.strikes.strike(deviceKey(deviceId), now);
}

function audioResponse(bytes: Uint8Array): Response {
  return new Response(new Uint8Array(bytes), { status: 200, headers: AUDIO_HEADERS });
}

export function registerSayRoute(app: Hono, deps: AppDeps): void {
  app.all(ROUTE, async (c) => {
    const startedAt = deps.now();

    // VOICE-4.7: GET only; nothing else is read (no body, no token work).
    if (c.req.method !== 'GET') {
      logRequest(deps.logger, deps.config, {
        route: ROUTE, status: 404, verdict: 'bad_method', now: deps.now(), startedAt,
        ip: c.req.header('x-client-ip') ?? 'unknown', cache: 'none',
      });
      return errorResponse(c, 404, 'bad_request');
    }

    const gate = runSayGate(c.req.raw, deps);
    if (!gate.ok) return rejectFromGate(c, deps, gate, startedAt);

    const { word, deviceId, ip } = gate;
    const log = (
      status: number,
      verdict: string,
      cache: 'hit' | 'miss' | 'none',
      providerKind?: string,
    ): void => {
      logRequest(deps.logger, deps.config, {
        route: ROUTE, status, verdict, now: deps.now(), startedAt, ip, deviceId, cache,
        ...(providerKind !== undefined ? { providerKind } : {}),
      });
    };

    let cacheState: 'miss' | 'none' = 'none';
    try {
      const hit = await deps.voice.cache.get(word);
      if (hit !== null) {
        log(200, 'ok', 'hit');
        return audioResponse(hit);
      }
      cacheState = 'miss';

      const scheduler = deps.voice.scheduler;
      if (scheduler === null) {
        log(503, 'worker_not_configured', 'miss');
        return errorResponse(c, 503, 'voice_unavailable');
      }

      const res = await scheduler.request(word);
      switch (res.kind) {
        case 'queue_full':
        case 'queue_timeout':
        case 'synth_cap':
          log(503, res.kind, 'miss');
          return errorResponse(c, 503, 'voice_unavailable');
        case 'failed':
          if (res.reason === 'bad_audio') {
            log(502, 'bad_audio', 'miss', 'bad_audio');
            return errorResponse(c, 502, 'unreadable');
          }
          log(503, `worker_${res.reason}`, 'miss', res.reason);
          return errorResponse(c, 503, 'voice_unavailable');
        case 'ok':
          break;
      }

      if (!checkSayAudio(res.bytes)) {
        log(502, 'bad_audio', 'miss', 'bad_audio');
        return errorResponse(c, 502, 'unreadable');
      }
      // A joined request does not write a second time; both get the bytes.
      if (!res.shared) await deps.voice.cache.put(word, res.bytes);
      log(200, 'ok', 'miss');
      return audioResponse(res.bytes);
    } catch {
      log(502, 'internal_error', cacheState);
      return errorResponse(c, 502, 'unreadable');
    }
  });
}

function rejectFromGate(
  c: Parameters<typeof errorResponse>[0],
  deps: AppDeps,
  gate: GateReject,
  startedAt: number,
): Response {
  if (gate.strike) applyStrikes(deps, gate.ip, gate.deviceId);
  logRequest(deps.logger, deps.config, {
    route: ROUTE,
    status: gate.status,
    verdict: gate.verdict,
    now: deps.now(),
    startedAt,
    ip: gate.ip,
    cache: 'none',
    ...(gate.deviceId !== undefined ? { deviceId: gate.deviceId } : {}),
  });
  return errorResponse(c, gate.status, gate.code, gate.retryAfterSec);
}
