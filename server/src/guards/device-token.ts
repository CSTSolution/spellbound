/**
 * Anonymous, stateless device token.
 *
 *   payload   = "sb1." + b64url(deviceId[16]) + "." + expiresAtSec
 *   signature = b64url(HMAC_SHA256(secret, payload))
 *   token     = payload + "." + signature
 *
 * The token holds no personal data. It only gives a stable per-device key
 * for rate limits and strikes. `verifyToken` never throws.
 *
 * Refs: SNAP-8.2, SNAP-8.3; design section 3.3.
 */

import { createHmac, timingSafeEqual } from 'node:crypto';
import { hashId } from '../log.js';

export const TOKEN_PREFIX = 'sb1';
export const TOKEN_TTL_SEC = 90 * 24 * 60 * 60;
export const MAX_TOKEN_CHARS = 200;
export const DEVICE_ID_BYTES = 16;

/** 16 bytes = 22 base64url characters (no padding). */
const ID_RE = /^[A-Za-z0-9_-]{22}$/;
const EXP_RE = /^[0-9]{1,12}$/;
/** 32 bytes = 43 base64url characters (no padding). */
const SIG_RE = /^[A-Za-z0-9_-]{43}$/;

export type VerifyResult = { ok: true; deviceId: Uint8Array } | { ok: false };

const INVALID: VerifyResult = { ok: false };

function sign(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function issueToken(deviceId: Uint8Array, secret: string, nowSec: number): string {
  if (deviceId.length !== DEVICE_ID_BYTES) {
    throw new RangeError(`deviceId must be ${DEVICE_ID_BYTES} bytes`);
  }
  const expiresAt = Math.floor(nowSec) + TOKEN_TTL_SEC;
  const payload = `${TOKEN_PREFIX}.${Buffer.from(deviceId).toString('base64url')}.${expiresAt}`;
  return `${payload}.${sign(secret, payload)}`;
}

export function verifyToken(token: string, secret: string, nowSec: number): VerifyResult {
  try {
    if (typeof token !== 'string' || token.length === 0 || token.length > MAX_TOKEN_CHARS) return INVALID;
    const parts = token.split('.');
    if (parts.length !== 4) return INVALID;
    const [prefix, id, exp, sig] = parts;
    if (prefix !== TOKEN_PREFIX || id === undefined || exp === undefined || sig === undefined) return INVALID;
    if (!ID_RE.test(id) || !EXP_RE.test(exp) || !SIG_RE.test(sig)) return INVALID;

    // Compare the signature as the exact string we would issue, so a changed
    // unused trailing bit in the last base64url character is also rejected.
    const expected = Buffer.from(sign(secret, `${prefix}.${id}.${exp}`), 'utf8');
    const given = Buffer.from(sig, 'utf8');
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return INVALID;

    if (!(Number(exp) > nowSec)) return INVALID;

    const bytes = Buffer.from(id, 'base64url');
    if (bytes.length !== DEVICE_ID_BYTES) return INVALID;
    return { ok: true, deviceId: new Uint8Array(bytes) };
  } catch {
    return INVALID;
  }
}

/** First 12 hex chars of HMAC_SHA256(secret, "log:" + b64url(deviceId)). For log lines only. */
export function deviceHash(deviceId: Uint8Array, secret: string): string {
  return hashId(secret, 'log', Buffer.from(deviceId).toString('base64url'));
}
