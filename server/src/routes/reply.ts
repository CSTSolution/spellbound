/**
 * The only place that builds an error response body (SNAP-12.6): `{error: code}`
 * with a code from the fixed table, plus `Retry-After` when given. Also holds
 * the request-log helper so both routes write the same fields (SNAP-13.1).
 */

import type { Context } from 'hono';
import type { Config } from '../config.js';
import type { ErrorCode } from '../guards/gate.js';
import { deviceHash } from '../guards/device-token.js';
import { hashId, type Logger } from '../log.js';

export type ErrorStatus = 400 | 401 | 404 | 413 | 415 | 429 | 502 | 503;

export function errorResponse(c: Context, status: ErrorStatus, code: ErrorCode, retryAfterSec?: number): Response {
  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  if (retryAfterSec !== undefined) headers['Retry-After'] = String(Math.max(1, Math.ceil(retryAfterSec)));
  return c.json({ error: code }, status, headers);
}

export type RequestLog = {
  route: string;
  status: number;
  verdict: string;
  now: number;
  startedAt: number;
  ip: string;
  deviceId?: Uint8Array;
  inTok?: number;
  outTok?: number;
  costUsd?: number;
  stopReason?: string;
  providerKind?: string;
  providerStatus?: number;
  cache?: 'hit' | 'miss' | 'none';
};

/** Write one request line. Hashes need the token secret; without it they are "none". */
export function logRequest(logger: Logger, config: Config, r: RequestLog): void {
  const secret = config.deviceTokenSecret;
  const canHash = config.tokensAvailable;
  logger.request({
    ts: new Date(r.now).toISOString(),
    route: r.route,
    status: r.status,
    verdict: r.verdict,
    deviceHash: canHash && r.deviceId !== undefined ? deviceHash(r.deviceId, secret) : 'none',
    ipHash: canHash ? hashId(secret, 'ip', r.ip) : 'none',
    inTok: r.inTok ?? 0,
    outTok: r.outTok ?? 0,
    costUsd: r.costUsd ?? 0,
    latencyMs: Math.max(0, r.now - r.startedAt),
    stopReason: r.stopReason ?? 'none',
    ...(r.providerKind !== undefined ? { providerKind: r.providerKind } : {}),
    ...(r.providerStatus !== undefined ? { providerStatus: r.providerStatus } : {}),
    ...(r.cache !== undefined ? { cache: r.cache } : {}),
  });
}
