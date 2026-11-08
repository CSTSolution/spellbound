/**
 * Layer 1: the gate that every /api/wordlist request passes before any model
 * call. Cheapest check first; the order is part of the contract.
 *
 *   G0  kill switch / config not usable      503 ai_unavailable   (no strike)
 *   G1  client IP from X-Client-IP only
 *   G2  temporary block on the IP key        429 rate_limited     (body not read)
 *   G3  device token valid                   401 unauthorized     (strike; counts on the IP limiter)
 *       temporary block on the device key    429 rate_limited     (body not read)
 *   G4  record IP + device hits, check limits 429 rate_limited
 *   G5  content type and Content-Length      400 / 413            (strike)
 *   G6  read the body with a streaming cap   413                  (strike)
 *   G7  exactly one image                    400 / 413            (strike)
 *   G8  magic bytes, declared MIME, size     415 / 413            (strike)
 *   G9  reserve the worst-case budget        503 ai_unavailable   (no strike)
 *
 * A call that fails at G5..G9 has already been counted at G4 (SNAP-9.5).
 * The gate never calls the model and never logs; the route applies strikes,
 * logs and settles the budget. It takes a narrow request type so tests can
 * pass a counted stream and prove the body was not read.
 *
 * Refs: SNAP-9.1 to SNAP-9.12; design section 3.4.
 */

import type { Config } from '../config.js';
import { IMAGE_MAX_BYTES, capForContentType, parseImage, readCapped, type ReadResult } from './body.js';
import type { BudgetTracker, Ticket } from './budget.js';
import { clientIp } from './client-ip.js';
import { verifyToken, type VerifyResult } from './device-token.js';
import { sniffImageType, type SniffedType } from './image-sniff.js';
import { deviceRules, ipRules, type RateLimiter } from './rate-limiter.js';
import type { StrikeBlocker } from './strikes.js';

/** The fixed set of error codes a client can ever see (SNAP-12.6). */
export type ErrorCode =
  | 'ai_unavailable'
  | 'unauthorized'
  | 'rate_limited'
  | 'too_large'
  | 'bad_request'
  | 'unsupported_type'
  | 'unreadable'
  | 'voice_unavailable';

export type GateStatus = 400 | 401 | 413 | 415 | 429 | 503;

/** The part of a Request the gate reads. A Fetch `Request` fits. */
export type GateRequest = Pick<Request, 'headers' | 'body'>;

export type GateDeps = {
  config: Config;
  now: () => number;
  limiter: RateLimiter;
  strikes: StrikeBlocker;
  budget: BudgetTracker;
};

export type GatePass = {
  ok: true;
  image: { mediaType: SniffedType; bytes: Uint8Array };
  ticket: Ticket;
  deviceId: Uint8Array;
  ip: string;
};

export type GateReject = {
  ok: false;
  status: GateStatus;
  code: ErrorCode;
  /** Reason code for the log line. Never contains request data. */
  verdict: string;
  /** Add a strike against the IP key, and the device key when `deviceId` is set. */
  strike: boolean;
  retryAfterSec?: number;
  ip: string;
  /** Set once the token was verified. */
  deviceId?: Uint8Array;
};

export type GateResult = GatePass | GateReject;

/** Key of the IP in the rate limiter and strike counter. */
export function ipKey(ip: string): string {
  return `ip:${ip}`;
}

/** Key of the device in the rate limiter and strike counter. */
export function deviceKey(deviceId: Uint8Array): string {
  return `device:${Buffer.from(deviceId).toString('base64url')}`;
}

const BEARER_RE = /^Bearer ([^\s]+)$/i;
const CONTENT_LENGTH_RE = /^\d{1,15}$/;

export async function runGate(request: GateRequest, deps: GateDeps): Promise<GateResult> {
  const { config, limiter, strikes, budget } = deps;
  const now = deps.now();
  const ip = clientIp(request.headers);
  const ipK = ipKey(ip);
  let deviceId: Uint8Array | undefined;

  const fail = (
    status: GateStatus,
    code: ErrorCode,
    verdict: string,
    strike: boolean,
    retryAfterSec?: number,
  ): GateReject => {
    const result: GateReject = { ok: false, status, code, verdict, strike, ip };
    if (retryAfterSec !== undefined) result.retryAfterSec = retryAfterSec;
    if (deviceId !== undefined) result.deviceId = deviceId;
    return result;
  };

  // G0: kill switch and fail-closed configuration. One comparison, no body, no token.
  if (config.aiDisabled) return fail(503, 'ai_unavailable', 'kill_switch', false);
  if (!config.aiAvailable || !config.tokensAvailable) return fail(503, 'ai_unavailable', 'not_configured', false);

  // G2: temporary block on the IP key (G1 above gave us the key). Body is not read.
  const ipBlockedSec = strikes.blockRemainingSec(ipK, now);
  if (ipBlockedSec > 0) return fail(429, 'rate_limited', 'blocked_ip', false, ipBlockedSec);

  // G3: token.
  const tokenText = BEARER_RE.exec(request.headers.get('authorization') ?? '')?.[1];
  const verified: VerifyResult =
    tokenText === undefined ? { ok: false } : verifyToken(tokenText, config.deviceTokenSecret, Math.floor(now / 1000));
  if (!verified.ok) {
    // A failed token still counts against the IP limiter.
    limiter.hit(ipK, ipRules(config.limits), now);
    return fail(401, 'unauthorized', tokenText === undefined ? 'no_token' : 'bad_token', true);
  }
  deviceId = verified.deviceId;
  const deviceK = deviceKey(deviceId);

  const deviceBlockedSec = strikes.blockRemainingSec(deviceK, now);
  if (deviceBlockedSec > 0) return fail(429, 'rate_limited', 'blocked_device', false, deviceBlockedSec);

  // G4: record the call on both keys first, then decide.
  const ipHit = limiter.hit(ipK, ipRules(config.limits), now);
  const deviceHit = limiter.hit(deviceK, deviceRules(config.limits), now);
  if (!ipHit.allowed || !deviceHit.allowed) {
    const wait = Math.max(ipHit.allowed ? 0 : ipHit.retryAfterSec, deviceHit.allowed ? 0 : deviceHit.retryAfterSec);
    return fail(429, 'rate_limited', deviceHit.allowed ? 'ip_limit' : 'device_limit', false, wait);
  }

  // G5: content type and declared length, before reading anything.
  const contentType = request.headers.get('content-type');
  const cap = capForContentType(contentType);
  if (cap === null) return fail(400, 'bad_request', 'bad_content_type', true);
  const lengthHeader = request.headers.get('content-length');
  if (lengthHeader !== null) {
    if (!CONTENT_LENGTH_RE.test(lengthHeader)) return fail(400, 'bad_request', 'bad_content_length', true);
    if (Number(lengthHeader) > cap) return fail(413, 'too_large', 'content_length', true);
  }

  // G6: streaming read with a hard cap.
  let read: ReadResult;
  try {
    read = await readCapped(request.body, cap);
  } catch {
    // A broken connection is not the caller's abuse: no strike.
    return fail(400, 'bad_request', 'body_read_error', false);
  }
  if (read.tooLarge) return fail(413, 'too_large', 'body_too_large', true);

  // G7: exactly one image.
  const parsed = await parseImage(contentType, read.bytes);
  if (!parsed.ok) {
    return parsed.reason === 'too_large'
      ? fail(413, 'too_large', 'image_too_large', true)
      : fail(400, 'bad_request', 'not_one_image', true);
  }

  // G8: size, then the type from the first bytes. The declared MIME is never trusted:
  // when present it must equal the sniffed type (which is always an allowed type).
  if (parsed.bytes.length > IMAGE_MAX_BYTES) return fail(413, 'too_large', 'image_too_large', true);
  const mediaType = sniffImageType(parsed.bytes);
  if (mediaType === null) return fail(415, 'unsupported_type', 'bad_magic', true);
  const declared = parsed.declaredMime?.split(';')[0]?.trim().toLowerCase();
  if (declared !== undefined && declared !== '' && declared !== mediaType) {
    return fail(415, 'unsupported_type', 'mime_mismatch', true);
  }

  // G9: reserve the worst-case cost. Last gate before the model.
  const reserved = budget.reserve(now);
  if (!reserved.ok) return fail(503, 'ai_unavailable', 'budget_exhausted', false);

  return { ok: true, image: { mediaType, bytes: parsed.bytes }, ticket: reserved.ticket, deviceId, ip };
}
