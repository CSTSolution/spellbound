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
import { createVoiceDeps, type VoiceDeps } from './voice/deps.js';
import { WorkerFailure, type Clock, type SynthRun } from './voice/scheduler.js';
import type { VoiceFs } from './voice/cache.js';

// --- fake voice worker and clock -----------------------------------------------

/** Timers you advance by hand. */
export class FakeTimerClock implements Clock {
  now = 0;
  private nextId = 1;
  private readonly timers = new Map<number, { at: number; fn: () => void }>();
  setTimeout(fn: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.set(id, { at: this.now + ms, fn });
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      let bestId = -1;
      let bestAt = Infinity;
      for (const [id, t] of this.timers) {
        if (t.at <= target && t.at < bestAt) {
          bestAt = t.at;
          bestId = id;
        }
      }
      if (bestId === -1) break;
      const t = this.timers.get(bestId);
      this.timers.delete(bestId);
      this.now = Math.max(this.now, bestAt);
      t?.fn();
    }
    this.now = target;
  }
}

/** A worker you script. It counts calls and never touches a network. */
export class FakeWorker {
  /** Every word it was asked to voice, in order. */
  readonly words: string[] = [];
  active = 0;
  maxActive = 0;
  /** What a call returns. Default: valid MP3 bytes. May throw or never settle. */
  reply: (word: string) => Uint8Array | Promise<Uint8Array> = () => mp3Bytes();
  private gate: Promise<void> | null = null;

  get calls(): number {
    return this.words.length;
  }

  /** Hold every call until the returned function is called. */
  hold(): () => void {
    let release: () => void = () => undefined;
    this.gate = new Promise<void>((resolve) => {
      release = () => {
        this.gate = null;
        resolve();
      };
    });
    return release;
  }

  /** Make calls fail with a worker failure of this kind. */
  failWith(reason: 'unreachable' | 'timeout' | 'status' | 'bad_audio'): void {
    this.reply = () => {
      throw new WorkerFailure(reason);
    };
  }

  /** Make calls never settle. */
  hang(): void {
    this.reply = () => new Promise<Uint8Array>(() => undefined);
  }

  readonly run: SynthRun = async (word) => {
    this.words.push(word);
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    try {
      if (this.gate !== null) await this.gate;
      return await this.reply(word);
    } finally {
      this.active -= 1;
    }
  };
}

// --- fake voice file system ------------------------------------------------------

export type FsCall =
  | { op: 'mkdir' | 'list' | 'read' | 'remove'; path: string }
  | { op: 'writeFile'; path: string; bytes: Uint8Array }
  | { op: 'rename'; from: string; to: string };

/** In-memory `VoiceFs` that records every call. Paths are full strings. */
export class MemoryVoiceFs implements VoiceFs {
  readonly files = new Map<string, Uint8Array>();
  readonly calls: FsCall[] = [];
  failWrite = false;
  failRename = false;

  mkdir(dir: string): Promise<void> {
    this.calls.push({ op: 'mkdir', path: dir });
    return Promise.resolve();
  }
  list(dir: string): Promise<string[]> {
    this.calls.push({ op: 'list', path: dir });
    const prefix = dir.endsWith('/') ? dir : `${dir}/`;
    return Promise.resolve(
      [...this.files.keys()].filter((p) => p.startsWith(prefix)).map((p) => p.slice(prefix.length)),
    );
  }
  read(path: string): Promise<Uint8Array | null> {
    this.calls.push({ op: 'read', path });
    return Promise.resolve(this.files.get(path) ?? null);
  }
  writeFile(path: string, bytes: Uint8Array): Promise<void> {
    this.calls.push({ op: 'writeFile', path, bytes });
    if (this.failWrite) return Promise.reject(new Error('disk full'));
    this.files.set(path, bytes);
    return Promise.resolve();
  }
  rename(from: string, to: string): Promise<void> {
    this.calls.push({ op: 'rename', from, to });
    if (this.failRename) return Promise.reject(new Error('rename failed'));
    const bytes = this.files.get(from);
    if (bytes === undefined) return Promise.reject(new Error('missing'));
    this.files.delete(from);
    this.files.set(to, bytes);
    return Promise.resolve();
  }
  remove(path: string): Promise<void> {
    this.calls.push({ op: 'remove', path });
    this.files.delete(path);
    return Promise.resolve();
  }

  /** Calls that change the disk (everything except mkdir/list/read). */
  get mutations(): FsCall[] {
    return this.calls.filter((c) => c.op === 'writeFile' || c.op === 'rename' || c.op === 'remove');
  }
}

/** Smallest bytes that pass `checkSayAudio`. */
export function mp3Bytes(extra = 16, fill = 7): Uint8Array {
  return Uint8Array.from([0xff, 0xfb, ...new Array<number>(extra).fill(fill)]);
}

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
  voice: VoiceDeps;
  voiceFs: MemoryVoiceFs;
  worker: FakeWorker;
  vclock: FakeTimerClock;
  /** URLs the real worker client would have fetched (only with `workerFromConfig`). */
  fetchedUrls: string[];
};

export type HarnessOptions = {
  client?: FakeClient | null;
  store?: BudgetStore;
  /** `null` = no worker (the scheduler is absent). Default: a fresh fake worker. */
  worker?: FakeWorker | null;
  /** Build the worker client from `VOICE_WORKER_URL` instead of the fake worker. */
  workerFromConfig?: boolean;
  voiceFs?: MemoryVoiceFs;
};

export function makeHarness(
  envOverrides: Record<string, string | undefined> = {},
  options: HarnessOptions = {},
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
  const worker = options.worker === undefined || options.worker === null ? new FakeWorker() : options.worker;
  const voiceFs = options.voiceFs ?? new MemoryVoiceFs();
  const vclock = new FakeTimerClock();
  const fetchedUrls: string[] = [];
  const fakeFetch = ((url: string | URL | Request) => {
    fetchedUrls.push(String(url));
    return Promise.reject(new Error('no network in tests'));
  }) as typeof fetch;
  let fileCounter = 0;
  const voice = createVoiceDeps({
    config,
    fs: voiceFs,
    fetch: fakeFetch,
    now: () => clock.now,
    random: (length) => new Uint8Array(length).fill((fileCounter += 1) & 0xff),
    clock: vclock,
    ...(options.workerFromConfig === true ? {} : { run: options.worker === null ? null : worker.run }),
  });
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
    voice,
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
    voice,
    voiceFs,
    worker,
    vclock,
    fetchedUrls,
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

export type SaysRequestOptions = {
  ip?: string | null;
  /** `null` = no Authorization header. Default: a valid token. */
  token?: string | null;
  method?: string;
  /** The exact query string (without `?`), instead of `word=<encoded word>`. */
  query?: string;
  headers?: Record<string, string>;
  /** Send a body (only for methods that allow it). */
  body?: string;
};

/** `GET /api/say?word=<word>` with the same defaults as `wordlistRequest`. */
export function saysRequest(word: string | null, options: SaysRequestOptions = {}): Request {
  const headers = new Headers(options.headers);
  const ip = options.ip === undefined ? DEFAULT_IP : options.ip;
  if (ip !== null) headers.set('x-client-ip', ip);
  const token = options.token === undefined ? validToken() : options.token;
  if (token !== null) headers.set('authorization', `Bearer ${token}`);
  const query = options.query ?? (word === null ? '' : `word=${encodeURIComponent(word)}`);
  const url = `http://test.local/api/say${query === '' ? '' : `?${query}`}`;
  const method = options.method ?? 'GET';
  const hasBody = options.body !== undefined && method !== 'GET' && method !== 'HEAD';
  return new Request(url, { method, headers, ...(hasBody ? { body: options.body } : {}) });
}

export function deviceRequest(ip: string | null = DEFAULT_IP): Request {
  const headers = new Headers();
  if (ip !== null) headers.set('x-client-ip', ip);
  return new Request('http://test.local/api/device', { method: 'POST', headers });
}
