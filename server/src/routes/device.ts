/**
 * POST /api/device: issue an anonymous, stateless device token.
 *
 * No body and no credentials are read. The call is rate-limited per client
 * IP, and blocked calls count too (SNAP-8.4). The response is exactly
 * `{ token }`.
 *
 * Refs: SNAP-8.1 to SNAP-8.5, SNAP-15.4.
 */

import type { Hono } from 'hono';
import { clientIp } from '../guards/client-ip.js';
import { DEVICE_ID_BYTES, issueToken } from '../guards/device-token.js';
import { mintRules } from '../guards/rate-limiter.js';
import type { AppDeps } from '../app.js';
import { errorResponse, logRequest } from './reply.js';

const ROUTE = '/api/device';

export function mintKey(ip: string): string {
  return `mint:${ip}`;
}

export function registerDeviceRoute(app: Hono, deps: AppDeps): void {
  app.post(ROUTE, (c) => {
    const startedAt = deps.now();
    const ip = clientIp(c.req.raw.headers);
    const done = (status: number, verdict: string): void =>
      logRequest(deps.logger, deps.config, { route: ROUTE, status, verdict, now: deps.now(), startedAt, ip });

    // Without a usable secret there is nothing to sign with (SNAP-8.5).
    if (!deps.config.tokensAvailable) {
      done(503, 'not_configured');
      return errorResponse(c, 503, 'ai_unavailable');
    }

    const hit = deps.limiter.hit(mintKey(ip), mintRules(deps.config.limits), startedAt);
    if (!hit.allowed) {
      done(429, 'mint_limit');
      return errorResponse(c, 429, 'rate_limited', hit.retryAfterSec);
    }

    const token = issueToken(deps.random(DEVICE_ID_BYTES), deps.config.deviceTokenSecret, Math.floor(startedAt / 1000));
    done(200, 'ok');
    return c.json({ token }, 200, { 'Cache-Control': 'no-store' });
  });
}
