/**
 * POST /api/wordlist: photo in, `{ words }` out.
 *
 *   gate (layer 1, G0..G9) -> buildRequest (layer 2) -> client.messages.create
 *   -> budget.settle -> validateModelOutput (layer 4) -> `{ words }`
 *
 * Error bodies come from `errorResponse` only. Provider errors are logged as
 * kind and status, never their message (SNAP-12.7). A provider 4xx or a
 * pre-send connection error releases the budget reservation; 5xx, timeouts
 * and unknown errors keep it as the cost (design 3.7 refund rule). A `refusal` or
 * `max_tokens` reply refunds the device's daily count (SNAP-12.1); every
 * other rejection stays charged, and the spend is always settled.
 *
 * Refs: SNAP-9, SNAP-10, SNAP-12, SNAP-13, SNAP-15.4; design section 3.10.
 */

import type { Hono } from 'hono';
import type { AppDeps } from '../app.js';
import { ProviderError, providerNeverBilled, type ProviderResponse } from '../ai/provider.js';
import { deviceKey, ipKey, runGate, type GateReject } from '../guards/gate.js';
import { validateModelOutput } from '../guards/output.js';
import { buildRequest } from '../guards/scope.js';
import { newCanary } from '../guards/vendor.js';
import { errorResponse, logRequest } from './reply.js';

const ROUTE = '/api/wordlist';

function applyStrikes(deps: AppDeps, ip: string, deviceId: Uint8Array | undefined): void {
  const now = deps.now();
  deps.strikes.strike(ipKey(ip), now);
  if (deviceId !== undefined) deps.strikes.strike(deviceKey(deviceId), now);
}

export function registerWordlistRoute(app: Hono, deps: AppDeps): void {
  app.post(ROUTE, async (c) => {
    const startedAt = deps.now();

    const gate = await runGate(c.req.raw, deps);
    if (!gate.ok) return rejectFromGate(c, deps, gate, startedAt);

    const { image, ticket, deviceId, ip } = gate;
    let settled = false;
    const settle = (usage?: { input: number; output: number }): number => {
      settled = true;
      return deps.budget.settle(ticket, usage);
    };

    try {
      // Fail closed: the gate only passes when AI is available, so a missing client is a wiring bug.
      if (deps.client === null) {
        settled = true;
        deps.budget.release(ticket);
        logRequest(deps.logger, deps.config, {
          route: ROUTE, status: 503, verdict: 'no_client', now: deps.now(), startedAt, ip, deviceId,
        });
        return errorResponse(c, 503, 'ai_unavailable');
      }

      const canary = newCanary();
      const request = buildRequest(
        { mediaType: image.mediaType, base64: Buffer.from(image.bytes).toString('base64') },
        canary,
      );

      let resp: ProviderResponse;
      try {
        resp = await deps.client.messages.create(request);
      } catch (error) {
        // Refund rule (design 3.7): release for provider 4xx and pre-send connection
        // errors; otherwise usage is unknown and the reservation stays as the cost.
        let costUsd: number;
        if (providerNeverBilled(error)) {
          settled = true;
          costUsd = deps.budget.release(ticket);
        } else {
          costUsd = settle();
        }
        const kind = error instanceof ProviderError ? error.kind : 'unknown';
        const status = error instanceof ProviderError ? error.status : undefined;
        logRequest(deps.logger, deps.config, {
          route: ROUTE, status: 502, verdict: 'provider_error', now: deps.now(), startedAt, ip, deviceId, costUsd,
          providerKind: kind,
          ...(status !== undefined ? { providerStatus: status } : {}),
        });
        return errorResponse(c, 502, 'unreadable');
      }

      const costUsd = settle(resp.usage);
      const inTok = Number.isFinite(resp.usage.input) ? resp.usage.input : 0;
      const outTok = Number.isFinite(resp.usage.output) ? resp.usage.output : 0;
      const verdict = validateModelOutput(resp, canary);

      if (!verdict.ok) {
        if (verdict.strike) applyStrikes(deps, ip, deviceId);
        if (resp.stop_reason === 'refusal' || resp.stop_reason === 'max_tokens') {
          deps.limiter.refund(deviceKey(deviceId));
        }
        logRequest(deps.logger, deps.config, {
          route: ROUTE, status: 502, verdict: verdict.reason, now: deps.now(), startedAt, ip, deviceId,
          inTok, outTok, costUsd, stopReason: String(resp.stop_reason),
        });
        return errorResponse(c, 502, 'unreadable');
      }

      logRequest(deps.logger, deps.config, {
        route: ROUTE, status: 200, verdict: 'ok', now: deps.now(), startedAt, ip, deviceId,
        inTok, outTok, costUsd, stopReason: String(resp.stop_reason),
      });
      return c.json({ words: verdict.words }, 200, { 'Cache-Control': 'no-store' });
    } catch {
      // Unexpected bug after the gate: never leave the reservation open, never leak the error.
      if (!settled) settle();
      logRequest(deps.logger, deps.config, {
        route: ROUTE, status: 502, verdict: 'internal_error', now: deps.now(), startedAt, ip, deviceId,
      });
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
    ...(gate.deviceId !== undefined ? { deviceId: gate.deviceId } : {}),
  });
  return errorResponse(c, gate.status, gate.code, gate.retryAfterSec);
}
