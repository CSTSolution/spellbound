/**
 * Gate of GET /api/say (steps S0 to S5 of design 5.2). Cheapest check first;
 * the order is part of the contract.
 *
 *   S0  kill switch / config not usable      503 voice_unavailable (no strike)
 *   S1  client IP from X-Client-IP only
 *   S2  temporary block on the IP key        429 rate_limited
 *   S3  device token valid                   401 unauthorized (strike; counts on the IP limiter)
 *       temporary block on the device key    429 rate_limited
 *   S4  input: exactly one `word`, a say word 400 bad_request (strike)
 *   S5  record IP + device hits, check limits 429 rate_limited
 *
 * The limiter keys are `say:`-prefixed so the /api/wordlist counters never
 * change; the strike keys are shared with /api/wordlist (VOICE-4.6). The gate
 * never calls the worker, never reads a body and never logs; the route logs
 * and applies strikes. It does not repair the input (VOICE-4.4).
 *
 * Refs: VOICE-4.1 to VOICE-4.7.
 */

import { parseSayWord } from '../../../shared/logic/voice-word.js';
import type { Config } from '../config.js';
import { clientIp } from './client-ip.js';
import { verifyToken, type VerifyResult } from './device-token.js';
import { deviceKey, ipKey, type GateReject } from './gate.js';
import { sayDeviceRules, sayIpRules, type RateLimiter } from './rate-limiter.js';
import type { StrikeBlocker } from './strikes.js';

export type SayGateRequest = { readonly url: string; readonly headers: Headers };

export type SayGateDeps = {
  config: Config;
  now: () => number;
  limiter: RateLimiter;
  strikes: StrikeBlocker;
};

export type SayGatePass = { ok: true; word: string; deviceId: Uint8Array; ip: string };

export type SayGateResult = SayGatePass | GateReject;

const BEARER_RE = /^Bearer ([^\s]+)$/i;

/** The one `word` value, or null when the query is not exactly `word=<one value>`. */
function singleWord(url: string): string | null {
  let params: URLSearchParams;
  try {
    params = new URL(url, 'http://local.invalid').searchParams;
  } catch {
    return null;
  }
  const entries = [...params.entries()];
  if (entries.length !== 1) return null;
  const [key, value] = entries[0] ?? ['', ''];
  return key === 'word' ? value : null;
}

export function runSayGate(request: SayGateRequest, deps: SayGateDeps): SayGateResult {
  const { config, limiter, strikes } = deps;
  const now = deps.now();
  const ip = clientIp(request.headers);
  const ipK = ipKey(ip);
  let deviceId: Uint8Array | undefined;

  const fail = (
    status: GateReject['status'],
    code: GateReject['code'],
    verdict: string,
    strike: boolean,
    retryAfterSec?: number,
  ): GateReject => {
    const result: GateReject = { ok: false, status, code, verdict, strike, ip };
    if (retryAfterSec !== undefined) result.retryAfterSec = retryAfterSec;
    if (deviceId !== undefined) result.deviceId = deviceId;
    return result;
  };

  // S0
  if (config.aiDisabled || config.voiceDisabled) return fail(503, 'voice_unavailable', 'kill_switch', false);
  if (!config.tokensAvailable) return fail(503, 'voice_unavailable', 'not_configured', false);

  // S2
  const ipBlockedSec = strikes.blockRemainingSec(ipK, now);
  if (ipBlockedSec > 0) return fail(429, 'rate_limited', 'blocked_ip', false, ipBlockedSec);

  // S3
  const tokenText = BEARER_RE.exec(request.headers.get('authorization') ?? '')?.[1];
  const verified: VerifyResult =
    tokenText === undefined ? { ok: false } : verifyToken(tokenText, config.deviceTokenSecret, Math.floor(now / 1000));
  if (!verified.ok) {
    limiter.hit(`say:${ipK}`, sayIpRules(config.limits), now);
    return fail(401, 'unauthorized', tokenText === undefined ? 'no_token' : 'bad_token', true);
  }
  deviceId = verified.deviceId;
  const deviceK = deviceKey(deviceId);
  const deviceBlockedSec = strikes.blockRemainingSec(deviceK, now);
  if (deviceBlockedSec > 0) return fail(429, 'rate_limited', 'blocked_device', false, deviceBlockedSec);

  // S4
  const raw = singleWord(request.url);
  const parsed = parseSayWord(raw);
  if (!parsed.ok) return fail(400, 'bad_request', 'bad_word', true);

  // S5: every valid call counts, cached or not.
  const ipHit = limiter.hit(`say:${ipK}`, sayIpRules(config.limits), now);
  const deviceHit = limiter.hit(`say:${deviceK}`, sayDeviceRules(config.limits), now);
  if (!ipHit.allowed || !deviceHit.allowed) {
    const wait = Math.max(ipHit.allowed ? 0 : ipHit.retryAfterSec, deviceHit.allowed ? 0 : deviceHit.retryAfterSec);
    return fail(429, 'rate_limited', deviceHit.allowed ? 'ip_limit' : 'device_limit', false, wait);
  }

  return { ok: true, word: parsed.word, deviceId, ip };
}
