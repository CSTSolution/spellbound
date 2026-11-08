/**
 * Shared fixtures for the route and red-team tests. Used by tests only: no
 * production file imports this module. Nothing here touches the network or
 * the disk; the model client is always a fake passed in through `createApp`.
 */

import type { Hono } from 'hono';
import type { AnthropicLike, ProviderResponse } from './ai/provider.js';
import { createApp, type AppDeps } from './app.js';
import { parseConfig, type Config } from './config.js';
import { BudgetTracker, type BudgetStore } from './guards/budget.js';
import { issueToken } from './guards/device-token.js';
import { RateLimiter } from './guards/rate-limiter.js';
import { StrikeBlocker } from './guards/strikes.js';
import type { WordsRequest } from './guards/scope.js';
import { createJsonLogger } from './log.js';

export const TEST_API_KEY = 'sk-ant-api03-TESTKEYTESTKEYTESTKEY0123456789';
export const TEST_SECRET = 'route-test-secret-route-test-secret-123';
export const NOW = 1_700_000_000_000;
export const NOW_SEC = Math.floor(NOW / 1000);
export const DEFAULT_IP = '203.0.113.7';
export const DEVICE_ID = new Uint8Array(16).fill(9);

export const BASE_ENV: Readonly<Record<string, string>> = {
  ANTHROPIC_API_KEY: TEST_API_KEY,
  DEVICE_TOKEN_SECRET: TEST_SECRET,
  AI_DAILY_BUDGET_USD: '10',
  AI_PRICE_IN_USD_PER_MTOK: '1',
  AI_PRICE_OUT_USD_PER_MTOK: '5',
};

export class MemoryBudgetStore implements BudgetStore {
  constructor(private text: string | null = null) {}
  load(): string | null {
    return this.text;
  }
  save(text: string): void {
    this.text = text;
  }
}

// --- fake model client -------------------------------------------------------

export type ReplyFn = (request: WordsRequest) => ProviderResponse | Promise<ProviderResponse>;

export class FakeClient implements AnthropicLike {
  readonly requests: WordsRequest[] = [];
  reply: ReplyFn = () => okReply(['cat', 'dog']);

  readonly messages = {
    create: async (args: WordsRequest): Promise<ProviderResponse> => {
      this.requests.push(args);
      return this.reply(args);
    },
  };

  get calls(): number {
    return this.requests.length;
  }
}

export const USAGE = { input: 3400, output: 30 } as const;

export function textReply(text: string, stopReason: string | null = 'end_turn'): ProviderResponse {
  return { stop_reason: stopReason, content: [{ type: 'text', text }], usage: { ...USAGE } };
}

export function okReply(words: readonly string[]): ProviderResponse {
  return textReply(JSON.stringify({ words }));
}

/** The canary line the real prompt carries: the fake model can leak the real one. */
export function canaryFrom(request: WordsRequest): string {
  const match = /Confidential reference: (\S+)/.exec(request.system);
  if (match?.[1] === undefined) throw new Error('canary not found in system prompt');
  return match[1];
}

// --- harness -------------------------------------------------------------------

export type Harness = {
  app: Hono;
  deps: AppDeps;
  config: Config;
  client: FakeClient;
  limiter: RateLimiter;
  strikes: StrikeBlocker;
  budget: BudgetTracker;
  clock: { now: number };
  /** Every finished JSON line the logger wrote (requests and events). */
  lines: string[];
  /** Only request lines, parsed. */
  requestLogs(): Array<Record<string, unknown>>;
};

export function makeHarness(
  envOverrides: Record<string, string | undefined> = {},
  options: { client?: FakeClient | null; store?: BudgetStore } = {},
): Harness {
  const config = parseConfig({ ...BASE_ENV, ...envOverrides });
  const client = options.client === undefined ? new FakeClient() : options.client;
  const clock = { now: NOW };
  const lines: string[] = [];
  const logger = createJsonLogger({
    write: (line) => lines.push(line),
    secrets: [TEST_API_KEY, TEST_SECRET],
  });
  const limiter = new RateLimiter({ maxKeys: config.limits.maxKeys });
  const strikes = new StrikeBlocker({
    maxKeys: config.limits.maxKeys,
    deviceThreshold: config.limits.strikesDevice,
    ipThreshold: config.limits.strikesIp,
  });
  const budget = new BudgetTracker(
    {
      dailyUsd: config.dailyBudgetUsd,
      priceInPerMTok: config.priceInPerMTok,
      priceOutPerMTok: config.priceOutPerMTok,
      store: options.store ?? new MemoryBudgetStore(),
    },
    NOW,
  );
  let counter = 0;
  const deps: AppDeps = {
    config,
    client,
    now: () => clock.now,
    // Deterministic but distinct ids per call.
    random: (length) => new Uint8Array(length).fill((counter += 1) & 0xff),
    logger,
    limiter,
    strikes,
    budget,
  };
  const app = createApp(deps);
  return {
    app,
    deps,
    config,
    client: client ?? new FakeClient(),
    limiter,
    strikes,
    budget,
    clock,
    lines,
    requestLogs: () =>
      lines
        .map((l) => JSON.parse(l) as Record<string, unknown>)
        .filter((l) => typeof l['route'] === 'string'),
  };
}

// --- requests --------------------------------------------------------------------

export const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
export const JPEG_SIGNATURE = [0xff, 0xd8, 0xff, 0xe0] as const;

export function pngBytes(extra = 16): Uint8Array {
  return Uint8Array.from([...PNG_SIGNATURE, ...new Array<number>(extra).fill(3)]);
}

export function jpegBytes(extra = 16): Uint8Array {
  return Uint8Array.from([...JPEG_SIGNATURE, ...new Array<number>(extra).fill(5)]);
}

export function validToken(deviceId: Uint8Array = DEVICE_ID, nowSec: number = NOW_SEC): string {
  return issueToken(deviceId, TEST_SECRET, nowSec);
}

export type WordlistRequestOptions = {
  ip?: string | null;
  /** `null` = no Authorization header. Default: a valid token. */
  token?: string | null;
  /** Default: a small PNG. */
  image?: Uint8Array;
  mime?: string;
  /** Extra form fields (must make the request invalid). */
  extraFields?: Record<string, string>;
  extraImages?: Uint8Array[];
  /** Send this exact body and content type instead of multipart. */
  raw?: { contentType: string; body: string | Uint8Array };
  headers?: Record<string, string>;
};

export function wordlistRequest(options: WordlistRequestOptions = {}): Request {
  const headers = new Headers(options.headers);
  const ip = options.ip === undefined ? DEFAULT_IP : options.ip;
  if (ip !== null) headers.set('x-client-ip', ip);
  const token = options.token === undefined ? validToken() : options.token;
  if (token !== null) headers.set('authorization', `Bearer ${token}`);

  if (options.raw !== undefined) {
    headers.set('content-type', options.raw.contentType);
    return new Request('http://test.local/api/wordlist', { method: 'POST', headers, body: options.raw.body });
  }

  const form = new FormData();
  const mime = options.mime ?? 'image/png';
  form.append('image', new File([options.image ?? pngBytes()], 'photo', { type: mime }));
  for (const extra of options.extraImages ?? []) form.append('image', new File([extra], 'photo2', { type: mime }));
  for (const [name, value] of Object.entries(options.extraFields ?? {})) form.append(name, value);
  return new Request('http://test.local/api/wordlist', { method: 'POST', headers, body: form });
}

export function deviceRequest(ip: string | null = DEFAULT_IP): Request {
  const headers = new Headers();
  if (ip !== null) headers.set('x-client-ip', ip);
  return new Request('http://test.local/api/device', { method: 'POST', headers });
}
