/**
 * Listener: reads the environment, builds the real dependencies and serves
 * the app. The only file that touches `process.env`, the file system and the
 * network socket.
 *
 * It binds to `HOST` (default 127.0.0.1). Behind Caddy keep it on loopback:
 * anything that can reach this port directly could forge `X-Client-IP`
 * (design D9). The startup line carries the port and booleans, never values.
 *
 * Run: `npm run dev:server` (`node --env-file=.env --import tsx server/src/index.ts`).
 *
 * Refs: SNAP-8.5, SNAP-9.10; design D9.
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import { createAnthropicClient } from './ai/anthropic-client.js';
import { createApp } from './app.js';
import { parseConfig } from './config.js';
import { BudgetTracker } from './guards/budget.js';
import { createFileBudgetStore, type FsOps } from './guards/budget-file-store.js';
import { RateLimiter } from './guards/rate-limiter.js';
import { StrikeBlocker } from './guards/strikes.js';
import { createJsonLogger } from './log.js';
import { createVoiceDeps } from './voice/deps.js';
import { createNodeVoiceFs } from './voice/fs.js';

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', '::1', 'localhost']);

const config = parseConfig(process.env);

const logger = createJsonLogger({
  write: (line) => {
    process.stdout.write(`${line}\n`);
  },
  secrets: [config.anthropicApiKey, config.deviceTokenSecret],
});

const fsOps: FsOps = {
  readFileSync: (path, encoding) => readFileSync(path, encoding),
  writeFileSync: (path, data) => writeFileSync(path, data),
  renameSync: (from, to) => renameSync(from, to),
  mkdirSync: (path, options) => mkdirSync(path, options),
};

const now = (): number => Date.now();

const voice = createVoiceDeps({
  config,
  fs: createNodeVoiceFs(),
  fetch: globalThis.fetch,
  now,
  random: (length) => new Uint8Array(randomBytes(length)),
  clock: {
    setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
});

// The cache must be ready before listening. If it cannot start, the route
// still works but stores nothing (a fixed line, no paths).
const cacheReady: Promise<void> = voice.cache.init().catch(() => {
  logger.error('startup_voice_cache', { problem: 'cache_init_failed' });
});

const budget = new BudgetTracker(
  {
    dailyUsd: config.dailyBudgetUsd,
    priceInPerMTok: config.priceInPerMTok,
    priceOutPerMTok: config.priceOutPerMTok,
    store: createFileBudgetStore(config.budgetFile, fsOps),
    logger,
  },
  now(),
);

const app = createApp({
  config,
  client: config.aiAvailable ? createAnthropicClient(config.anthropicApiKey) : null,
  now,
  random: (length) => new Uint8Array(randomBytes(length)),
  logger,
  limiter: new RateLimiter({ maxKeys: config.limits.maxKeys }),
  strikes: new StrikeBlocker({
    maxKeys: config.limits.maxKeys,
    deviceThreshold: config.limits.strikesDevice,
    ipThreshold: config.limits.strikesIp,
  }),
  budget,
  voice,
}); 

// One startup error per missing piece; the server keeps running and answers 503 (SNAP-8.5, SNAP-9.10).
if (!config.tokensAvailable) {
  logger.error('startup_config', { problem: 'device_token_secret_missing_or_short' });
}
if (!config.aiAvailable) {
  logger.error('startup_config', { problem: 'ai_key_budget_or_prices_missing_or_invalid' });
}
if (!LOOPBACK_HOSTS.has(config.host)) {
  logger.info('startup_warning', { warning: 'host_is_not_loopback', host: config.host });
}

void cacheReady.then(() => {
  serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
    logger.info('listening', {
      port: info.port,
      aiAvailable: config.aiAvailable,
      tokensAvailable: config.tokensAvailable,
      aiDisabled: config.aiDisabled,
      voiceDisabled: config.voiceDisabled,
      voiceWorkerConfigured: config.voiceWorkerUrl !== '',
    });
  });
});
