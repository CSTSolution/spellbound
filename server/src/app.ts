/**
 * `createApp(deps)`: the Hono app, built from injected dependencies only.
 *
 * Nothing here reads `process.env` or imports the Anthropic SDK, so tests
 * build the app with a fake client and a fake clock (SNAP-15.3). Every error
 * body is `{ error: code }` from the fixed table (SNAP-12.6).
 */

import { Hono } from 'hono';
import type { AnthropicLike } from './ai/provider.js';
import type { Config } from './config.js';
import type { BudgetTracker } from './guards/budget.js';
import type { RateLimiter } from './guards/rate-limiter.js';
import type { StrikeBlocker } from './guards/strikes.js';
import type { Logger } from './log.js';
import { registerDeviceRoute } from './routes/device.js';
import { errorResponse } from './routes/reply.js';
import { registerSayRoute } from './routes/say.js';
import { registerWordlistRoute } from './routes/wordlist.js';
import type { VoiceDeps } from './voice/deps.js';

export type AppDeps = {
  config: Config;
  /** `null` when AI is not configured; the gate returns 503 before it is used. */
  client: AnthropicLike | null;
  now: () => number;
  /** Cryptographically random bytes (device ids). */
  random: (length: number) => Uint8Array;
  logger: Logger;
  limiter: RateLimiter;
  strikes: StrikeBlocker;
  budget: BudgetTracker;
  /** Cache and scheduler of /api/say. */
  voice: VoiceDeps;
};

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  registerDeviceRoute(app, deps);
  registerWordlistRoute(app, deps);
  registerSayRoute(app, deps);

  app.notFound((c) => errorResponse(c, 404, 'bad_request'));

  // A bug must not leak anything: log the class name only, answer with a fixed code.
  app.onError((error, c) => {
    deps.logger.error('unhandled_error', { errorClass: error instanceof Error ? error.name : 'unknown' });
    return errorResponse(c, 502, 'unreadable');
  });

  return app;
}
