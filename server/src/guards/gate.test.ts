/**
 * Tests for gate.ts (layer 1 pipeline).
 * Properties: P-ORDER-1, P-ORDER-2, P-ORDER-3, P-SNIFF-2, P-SNIFF-3, P-SIZE-1, P-ONE-1.
 *
 * The gate has no model client. "No model call" is checked as: the result is
 * a rejection and nothing was reserved in the budget (a reservation is the
 * last step before the model call). The route-level tests with a fake client
 * (routes/wordlist.test.ts) also assert 0 client calls.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { parseConfig, type Config } from '../config.js';
import { MULTIPART_CAP, IMAGE_MAX_BYTES } from './body.js';
import { BudgetTracker, type BudgetStore } from './budget.js';
import { TOKEN_TTL_SEC, issueToken } from './device-token.js';
import {
  deviceKey,
  ipKey,
  runGate,
  type ErrorCode,
  type GateDeps,
  type GatePass,
  type GateReject,
  type GateRequest,
  type GateResult,
  type GateStatus,
} from './gate.js';
import { sniffImageType, type SniffedType } from './image-sniff.js';
import { RateLimiter, deviceRules, ipRules } from './rate-limiter.js';
import { StrikeBlocker } from './strikes.js';

const SECRET = 'gate-test-secret-gate-test-secret-12345';
const NOW = 1_700_000_000_000;
const NOW_SEC = Math.floor(NOW / 1000);
const TODAY = new Date(NOW).toISOString().slice(0, 10);
const DEFAULT_IP = '203.0.113.7';
const DEVICE_ID = new Uint8Array(16).fill(1);

const ENV: Record<string, string> = {
  ANTHROPIC_API_KEY: 'test-key-not-a-real-key',
  DEVICE_TOKEN_SECRET: SECRET,
  AI_DAILY_BUDGET_USD: '10',
  AI_PRICE_IN_USD_PER_MTOK: '1',
  AI_PRICE_OUT_USD_PER_MTOK: '5',
};

const ERROR_CODES: readonly ErrorCode[] = [
  'ai_unavailable',
  'unauthorized',
  'rate_limited',
  'too_large',
  'bad_request',
  'unsupported_type',
  'unreadable',
];

// --- fixtures -------------------------------------------------------------

class MemStore implements BudgetStore {
  constructor(private text: string | null = null) {}
  load(): string | null {
    return this.text;
  }
  save(text: string): void {
    this.text = text;
  }
}

type Ctx = {
  config: Config;
  deps: GateDeps;
  limiter: RateLimiter;
  strikes: StrikeBlocker;
  budget: BudgetTracker;
};

function makeCtx(envOverrides: Record<string, string> = {}, store: BudgetStore = new MemStore()): Ctx {
  const config = parseConfig({ ...ENV, ...envOverrides });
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
      store,
    },
    NOW,
  );
  return { config, deps: { config, now: () => NOW, limiter, strikes, budget }, limiter, strikes, budget };
}

const validToken = (): string => issueToken(DEVICE_ID, SECRET, NOW_SEC);

const SIGNATURES: Record<SniffedType, number[]> = {
  'image/jpeg': [0xff, 0xd8, 0xff, 0xe0],
  'image/png': [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  'image/webp': [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50],
};

function imageBytes(type: SniffedType, extra = 8): Uint8Array {
  return Uint8Array.from([...SIGNATURES[type], ...new Array<number>(extra).fill(7)]);
}

type Part = { name: string; value: string | Uint8Array; type?: string };

async function encodeMultipart(parts: Part[]): Promise<{ contentType: string; bytes: Uint8Array }> {
  const form = new FormData();
  for (const part of parts) {
    if (typeof part.value === 'string') form.append(part.name, part.value);
    else form.append(part.name, new File([part.value], 'photo', { type: part.type ?? '' }));
  }
  const response = new Response(form);
  return {
    contentType: response.headers.get('content-type') ?? '',
    bytes: new Uint8Array(await response.arrayBuffer()),
  };
}

/** A pull-based stream (highWaterMark 0) that counts pulls, so "never read" is observable. */
function countedBody(bytes: Uint8Array, chunkSize = 16_384): { stream: ReadableStream<Uint8Array>; pulls: () => number } {
  let offset = 0;
  let pulls = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        pulls += 1;
        if (offset >= bytes.length) {
          controller.close();
          return;
        }
        const end = Math.min(bytes.length, offset + chunkSize);
        controller.enqueue(bytes.subarray(offset, end));
        offset = end;
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, pulls: () => pulls };
}

type RequestOptions = {
  ip?: string | null;
  token?: string | null;
  contentType?: string | null;
  contentLength?: string;
  body: Uint8Array;
  extraHeaders?: Record<string, string>;
};

type Built = { request: GateRequest; reads: () => number };

function buildRequest(o: RequestOptions): Built {
  const headers = new Headers(o.extraHeaders ?? {});
  const ip = o.ip === undefined ? DEFAULT_IP : o.ip;
  if (ip !== null) headers.set('x-client-ip', ip);
  const token = o.token === undefined ? validToken() : o.token;
  if (token !== null) headers.set('authorization', `Bearer ${token}`);
  if (o.contentType !== undefined && o.contentType !== null) headers.set('content-type', o.contentType);
  if (o.contentLength !== undefined) headers.set('content-length', o.contentLength);
  const { stream, pulls } = countedBody(o.body);
  return { request: { headers, body: stream }, reads: pulls };
}

async function multipartRequest(
  parts: Part[],
  overrides: Omit<RequestOptions, 'body' | 'contentType'> = {},
): Promise<Built> {
  const { contentType, bytes } = await encodeMultipart(parts);
  return buildRequest({ ...overrides, contentType, body: bytes });
}

async function validRequest(
  type: SniffedType = 'image/png',
  overrides: Omit<RequestOptions, 'body' | 'contentType'> = {},
): Promise<Built> {
  return multipartRequest([{ name: 'image', value: imageBytes(type), type }], overrides);
}

function rejected(result: GateResult): GateReject {
  if (result.ok) throw new Error('expected a rejection');
  return result;
}

function passed(result: GateResult): GatePass {
  if (!result.ok) throw new Error(`expected a pass, got ${result.status} ${result.verdict}`);
  return result;
}

function expectReject(result: GateResult, status: GateStatus, code: ErrorCode, strike: boolean): GateReject {
  const r = rejected(result);
  expect({ status: r.status, code: r.code, strike: r.strike }).toEqual({ status, code, strike });
  return r;
}

// --- unit tests: one per step ----------------------------------------------

describe('runGate — a valid request', () => {
  it('passes a PNG multipart upload and reserves budget', async () => {
    const ctx = makeCtx();
    const { request } = await validRequest('image/png');
    const result = passed(await runGate(request, ctx.deps));
    expect(result.image.mediaType).toBe('image/png');
    expect(Array.from(result.image.bytes)).toEqual(Array.from(imageBytes('image/png')));
    expect(Array.from(result.deviceId)).toEqual(Array.from(DEVICE_ID));
    expect(result.ip).toBe(DEFAULT_IP);
    expect(result.ticket.reservedUsd).toBeGreaterThan(0);
    expect(ctx.budget.reservedUsd).toBe(result.ticket.reservedUsd);
  });

  it('passes a JPEG and a WebP, and reports the sniffed type', async () => {
    for (const type of ['image/jpeg', 'image/webp'] as const) {
      const { request } = await validRequest(type);
      expect(passed(await runGate(request, makeCtx().deps)).image.mediaType).toBe(type);
    }
  });

  it('passes a JSON base64 upload', async () => {
    const bytes = imageBytes('image/jpeg');
    const body = new TextEncoder().encode(JSON.stringify({ image: Buffer.from(bytes).toString('base64') }));
    const { request } = buildRequest({ contentType: 'application/json', body });
    const result = passed(await runGate(request, makeCtx().deps));
    expect(result.image.mediaType).toBe('image/jpeg');
    expect(Array.from(result.image.bytes)).toEqual(Array.from(bytes));
  });

  it('records the call on both the IP key and the device key', async () => {
    const ctx = makeCtx();
    const { request } = await validRequest();
    await runGate(request, ctx.deps);
    expect(ctx.limiter.storedCount(ipKey(DEFAULT_IP))).toBe(1);
    expect(ctx.limiter.storedCount(deviceKey(DEVICE_ID))).toBe(1);
  });

  it('uses only X-Client-IP, not X-Forwarded-For', async () => {
    const { request } = await validRequest('image/png', { extraHeaders: { 'x-forwarded-for': '198.51.100.99' } });
    expect(passed(await runGate(request, makeCtx().deps)).ip).toBe(DEFAULT_IP);
  });

  it('a missing X-Client-IP maps to the shared key "unknown"', async () => {
    const { request } = await validRequest('image/png', { ip: null });
    expect(passed(await runGate(request, makeCtx().deps)).ip).toBe('unknown');
  });
});

describe('runGate — G0 kill switch and configuration', () => {
  it('AI_DISABLED=1 returns 503 without reading the body or the token', async () => {
    const ctx = makeCtx({ AI_DISABLED: '1' });
    const built = await validRequest('image/png', { token: 'garbage' });
    const r = expectReject(await runGate(built.request, ctx.deps), 503, 'ai_unavailable', false);
    expect(r.verdict).toBe('kill_switch');
    expect(built.reads()).toBe(0);
    expect(ctx.limiter.size).toBe(0);
  });

  it('a missing provider key, budget or secret returns 503 and no strike', async () => {
    const envs: Array<Record<string, string>> = [
      { ANTHROPIC_API_KEY: '' },
      { AI_DAILY_BUDGET_USD: '' },
      { AI_PRICE_OUT_USD_PER_MTOK: 'x' },
      { DEVICE_TOKEN_SECRET: 'short' },
    ];
    for (const env of envs) {
      const built = await validRequest();
      expectReject(await runGate(built.request, makeCtx(env).deps), 503, 'ai_unavailable', false);
      expect(built.reads()).toBe(0);
    }
  });
});

describe('runGate — G2 temporary blocks', () => {
  it('a blocked IP gets 429 with Retry-After and the body is not read', async () => {
    const ctx = makeCtx();
    for (let i = 0; i < ctx.config.limits.strikesIp; i++) ctx.strikes.strike(ipKey(DEFAULT_IP), NOW);
    const built = await validRequest();
    const r = expectReject(await runGate(built.request, ctx.deps), 429, 'rate_limited', false);
    expect(r.retryAfterSec).toBe(15 * 60);
    expect(r.verdict).toBe('blocked_ip');
    expect(built.reads()).toBe(0);
  });

  it('a blocked IP is refused even without a token', async () => {
    const ctx = makeCtx();
    for (let i = 0; i < ctx.config.limits.strikesIp; i++) ctx.strikes.strike(ipKey(DEFAULT_IP), NOW);
    const built = await validRequest('image/png', { token: null });
    expectReject(await runGate(built.request, ctx.deps), 429, 'rate_limited', false);
  });

  it('a blocked device with a valid token and a clean IP gets 429, body not read', async () => {
    const ctx = makeCtx();
    for (let i = 0; i < ctx.config.limits.strikesDevice; i++) ctx.strikes.strike(deviceKey(DEVICE_ID), NOW);
    const built = await validRequest();
    const r = expectReject(await runGate(built.request, ctx.deps), 429, 'rate_limited', false);
    expect(r.verdict).toBe('blocked_device');
    expect(built.reads()).toBe(0);
  });

  it('a block ends after 15 minutes', async () => {
    const ctx = makeCtx();
    for (let i = 0; i < ctx.config.limits.strikesIp; i++) ctx.strikes.strike(ipKey(DEFAULT_IP), NOW - 15 * 60 * 1000);
    const { request } = await validRequest();
    passed(await runGate(request, ctx.deps));
  });
});

describe('runGate — G3 token', () => {
  it('no token, a bad token and an expired token return 401 with a strike, body not read', async () => {
    const expired = issueToken(DEVICE_ID, SECRET, NOW_SEC - TOKEN_TTL_SEC - 10);
    const wrongSecret = issueToken(DEVICE_ID, 'a-different-secret-a-different-secret-1', NOW_SEC);
    for (const token of [null, '', 'not-a-token', expired, wrongSecret]) {
      const ctx = makeCtx();
      const built = await validRequest('image/png', { token });
      const r = expectReject(await runGate(built.request, ctx.deps), 401, 'unauthorized', true);
      expect(r.deviceId).toBeUndefined();
      expect(built.reads()).toBe(0);
      // A failed token still counts against the IP limiter.
      expect(ctx.limiter.storedCount(ipKey(DEFAULT_IP))).toBe(1);
    }
  });

  it('a request with both a bad token and an oversize body gets 401 and the body is not read', async () => {
    const ctx = makeCtx();
    const built = buildRequest({
      token: 'bad',
      contentType: 'multipart/form-data; boundary=x',
      contentLength: String(MULTIPART_CAP * 10),
      body: new Uint8Array(MULTIPART_CAP * 2),
    });
    expectReject(await runGate(built.request, ctx.deps), 401, 'unauthorized', true);
    expect(built.reads()).toBe(0);
  });

  it('a Bearer scheme is required', async () => {
    const ctx = makeCtx();
    const built = await validRequest('image/png', { token: null, extraHeaders: { authorization: validToken() } });
    expectReject(await runGate(built.request, ctx.deps), 401, 'unauthorized', true);
  });
});

describe('runGate — G4 rate limits', () => {
  it('allows 3 calls a minute per device and rejects the 4th with Retry-After', async () => {
    const ctx = makeCtx();
    for (let i = 0; i < 3; i++) passed(await runGate((await validRequest()).request, ctx.deps));
    const r = expectReject(await runGate((await validRequest()).request, ctx.deps), 429, 'rate_limited', false);
    expect(r.verdict).toBe('device_limit');
    expect(r.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(r.deviceId).toBeDefined();
  });

  it('limits the IP across different devices', async () => {
    const ctx = makeCtx({ LIMIT_IP_PER_MIN: '2' });
    for (let i = 0; i < 2; i++) {
      const token = issueToken(new Uint8Array(16).fill(10 + i), SECRET, NOW_SEC);
      passed(await runGate((await validRequest('image/png', { token })).request, ctx.deps));
    }
    const token = issueToken(new Uint8Array(16).fill(50), SECRET, NOW_SEC);
    const r = expectReject(await runGate((await validRequest('image/png', { token })).request, ctx.deps), 429, 'rate_limited', false);
    expect(r.verdict).toBe('ip_limit');
  });

  it('X-Forwarded-For rotation does not evade the IP limit', async () => {
    const ctx = makeCtx({ LIMIT_IP_PER_MIN: '2' });
    for (let i = 0; i < 2; i++) {
      const token = issueToken(new Uint8Array(16).fill(10 + i), SECRET, NOW_SEC);
      const built = await validRequest('image/png', { token, extraHeaders: { 'x-forwarded-for': `198.51.100.${i}` } });
      passed(await runGate(built.request, ctx.deps));
    }
    const token = issueToken(new Uint8Array(16).fill(50), SECRET, NOW_SEC);
    const built = await validRequest('image/png', { token, extraHeaders: { 'x-forwarded-for': '198.51.100.200' } });
    expectReject(await runGate(built.request, ctx.deps), 429, 'rate_limited', false);
  });

  it('rejected calls keep counting, so a retrying client stays limited', async () => {
    const ctx = makeCtx({ LIMIT_DEVICE_PER_MIN: '1' });
    passed(await runGate((await validRequest()).request, ctx.deps));
    for (let i = 0; i < 3; i++) {
      expectReject(await runGate((await validRequest()).request, ctx.deps), 429, 'rate_limited', false);
    }
    expect(ctx.limiter.storedCount(deviceKey(DEVICE_ID))).toBe(4);
  });
});

describe('runGate — G5 and G6 size', () => {
  const multipartType = 'multipart/form-data; boundary=x';

  it('rejects an unsupported content type with 400 and a strike', async () => {
    for (const contentType of ['text/plain', 'image/png', null]) {
      const built = buildRequest({ contentType, body: imageBytes('image/png') });
      expectReject(await runGate(built.request, makeCtx().deps), 400, 'bad_request', true);
      expect(built.reads()).toBe(0);
    }
  });

  it('rejects a bad Content-Length value with 400', async () => {
    const built = buildRequest({ contentType: multipartType, contentLength: '12abc', body: new Uint8Array(4) });
    expectReject(await runGate(built.request, makeCtx().deps), 400, 'bad_request', true);
    expect(built.reads()).toBe(0);
  });

  it('rejects a Content-Length over the cap with 413 without reading the body', async () => {
    const built = buildRequest({ contentType: multipartType, contentLength: String(MULTIPART_CAP + 1), body: new Uint8Array(10) });
    expectReject(await runGate(built.request, makeCtx().deps), 413, 'too_large', true);
    expect(built.reads()).toBe(0);
  });

  it('stops reading a stream that passes the cap when no Content-Length is sent', async () => {
    const body = new Uint8Array(MULTIPART_CAP + 5000);
    const built = buildRequest({ contentType: multipartType, body });
    expectReject(await runGate(built.request, makeCtx().deps), 413, 'too_large', true);
    // Pulled at most cap + one chunk, never the whole body.
    expect(built.reads() * 16_384).toBeLessThanOrEqual(MULTIPART_CAP + 2 * 16_384);
  });

  it('accepts an image of exactly 2 MB and rejects 2 MB + 1 (inside the multipart cap)', async () => {
    const exact = new Uint8Array(IMAGE_MAX_BYTES);
    exact.set(SIGNATURES['image/png']);
    const okRequest = await multipartRequest([{ name: 'image', value: exact, type: 'image/png' }]);
    passed(await runGate(okRequest.request, makeCtx().deps));

    const over = new Uint8Array(IMAGE_MAX_BYTES + 1);
    over.set(SIGNATURES['image/png']);
    const overRequest = await multipartRequest([{ name: 'image', value: over, type: 'image/png' }]);
    expectReject(await runGate(overRequest.request, makeCtx().deps), 413, 'too_large', true);
  });
});

describe('runGate — G7 one image', () => {
  it('rejects two images, an extra field, another name and a missing image with 400', async () => {
    const png = imageBytes('image/png');
    const cases: Part[][] = [
      [{ name: 'image', value: png, type: 'image/png' }, { name: 'image', value: png, type: 'image/png' }],
      [{ name: 'image', value: png, type: 'image/png' }, { name: 'note', value: 'hi' }],
      [{ name: 'photo', value: png, type: 'image/png' }],
      [{ name: 'image', value: 'not a file' }],
    ];
    for (const parts of cases) {
      const built = await multipartRequest(parts);
      expectReject(await runGate(built.request, makeCtx().deps), 400, 'bad_request', true);
    }
  });

  it('rejects a JSON body with an extra key or bad base64', async () => {
    const b64 = Buffer.from(imageBytes('image/png')).toString('base64');
    for (const value of [{ image: b64, extra: 1 }, { image: '!!!!' }, {}, { image: 5 }]) {
      const { request } = buildRequest({ contentType: 'application/json', body: new TextEncoder().encode(JSON.stringify(value)) });
      expectReject(await runGate(request, makeCtx().deps), 400, 'bad_request', true);
    }
  });

  it('an empty body is a 400', async () => {
    const { request } = buildRequest({ contentType: 'application/json', body: new Uint8Array(0) });
    expectReject(await runGate(request, makeCtx().deps), 400, 'bad_request', true);
  });
});

describe('runGate — G8 image type', () => {
  it('rejects a GIF, an HTML file and empty bytes with 415, even when the MIME says PNG', async () => {
    const gif = new TextEncoder().encode('GIF89a\x01\x00\x01\x00');
    const html = new TextEncoder().encode('<!doctype html><script>alert(1)</script>');
    for (const value of [gif, html, new Uint8Array(0)]) {
      const built = await multipartRequest([{ name: 'image', value, type: 'image/png' }]);
      const r = expectReject(await runGate(built.request, makeCtx().deps), 415, 'unsupported_type', true);
      expect(r.verdict).toBe('bad_magic');
    }
  });

  it('rejects a declared MIME that disagrees with the bytes', async () => {
    const built = await multipartRequest([{ name: 'image', value: imageBytes('image/png'), type: 'image/jpeg' }]);
    const r = expectReject(await runGate(built.request, makeCtx().deps), 415, 'unsupported_type', true);
    expect(r.verdict).toBe('mime_mismatch');
  });

  it('rejects a declared MIME that is not an image type, even with PNG bytes', async () => {
    const built = await multipartRequest([{ name: 'image', value: imageBytes('image/png'), type: 'text/html' }]);
    expectReject(await runGate(built.request, makeCtx().deps), 415, 'unsupported_type', true);
  });
});

describe('runGate — G9 budget', () => {
  it('returns 503 with no strike when the day is fully spent, and the call was still counted', async () => {
    const ctx = makeCtx({}, new MemStore(JSON.stringify({ day: TODAY, spentUsd: 10 })));
    const r = expectReject(await runGate((await validRequest()).request, ctx.deps), 503, 'ai_unavailable', false);
    expect(r.verdict).toBe('budget_exhausted');
    expect(ctx.budget.reservedUsd).toBe(0);
    expect(ctx.limiter.storedCount(ipKey(DEFAULT_IP))).toBe(1);
    expect(ctx.limiter.storedCount(deviceKey(DEVICE_ID))).toBe(1);
  });

  it('a corrupt budget file fails closed', async () => {
    const ctx = makeCtx({}, new MemStore('{oops'));
    expectReject(await runGate((await validRequest()).request, ctx.deps), 503, 'ai_unavailable', false);
  });
});

// --- properties --------------------------------------------------------------

const paramsArb = fc.record({
  ip: fc.ipV4(),
  garbage: fc.stringMatching(/^[A-Za-z0-9._-]{0,60}$/),
  junk: fc.uint8Array({ maxLength: 100 }),
  extra: fc.integer({ min: 0, max: 5000 }),
});
type Params = { ip: string; garbage: string; junk: Uint8Array; extra: number };

const SCENARIOS = [
  'kill_switch',
  'no_token',
  'bad_token',
  'expired_token',
  'device_limit',
  'ip_limit',
  'blocked_ip',
  'blocked_device',
  'bad_content_type',
  'oversize_header',
  'oversize_stream',
  'bad_magic',
  'two_images',
  'extra_field',
  'json_extra_key',
  'budget_zero',
] as const;
type Scenario = (typeof SCENARIOS)[number];

/** Scenarios that fail at G5..G9, after the call was counted at G4. */
const COUNTED_SCENARIOS: readonly Scenario[] = [
  'bad_content_type',
  'oversize_header',
  'oversize_stream',
  'bad_magic',
  'two_images',
  'extra_field',
  'json_extra_key',
  'budget_zero',
];

const EXPECTED: Record<Scenario, { status: GateStatus; code: ErrorCode }> = {
  kill_switch: { status: 503, code: 'ai_unavailable' },
  no_token: { status: 401, code: 'unauthorized' },
  bad_token: { status: 401, code: 'unauthorized' },
  expired_token: { status: 401, code: 'unauthorized' },
  device_limit: { status: 429, code: 'rate_limited' },
  ip_limit: { status: 429, code: 'rate_limited' },
  blocked_ip: { status: 429, code: 'rate_limited' },
  blocked_device: { status: 429, code: 'rate_limited' },
  bad_content_type: { status: 400, code: 'bad_request' },
  oversize_header: { status: 413, code: 'too_large' },
  oversize_stream: { status: 413, code: 'too_large' },
  bad_magic: { status: 415, code: 'unsupported_type' },
  two_images: { status: 400, code: 'bad_request' },
  extra_field: { status: 400, code: 'bad_request' },
  json_extra_key: { status: 400, code: 'bad_request' },
  budget_zero: { status: 503, code: 'ai_unavailable' },
};

async function buildScenario(name: Scenario, p: Params): Promise<{ ctx: Ctx; built: Built }> {
  const png = imageBytes('image/png');
  const pngPart: Part = { name: 'image', value: png, type: 'image/png' };
  const opts = { ip: p.ip };
  const ctx =
    name === 'kill_switch'
      ? makeCtx({ AI_DISABLED: '1' })
      : name === 'budget_zero'
        ? makeCtx({}, new MemStore(JSON.stringify({ day: TODAY, spentUsd: 10 })))
        : makeCtx();

  switch (name) {
    case 'no_token':
      return { ctx, built: await validRequest('image/png', { ...opts, token: null }) };
    case 'bad_token':
      return { ctx, built: await validRequest('image/png', { ...opts, token: `x${p.garbage}` }) };
    case 'expired_token':
      return {
        ctx,
        built: await validRequest('image/png', { ...opts, token: issueToken(DEVICE_ID, SECRET, NOW_SEC - TOKEN_TTL_SEC - 1 - p.extra) }),
      };
    case 'device_limit':
      for (let i = 0; i < ctx.config.limits.devicePerMin; i++) ctx.limiter.hit(deviceKey(DEVICE_ID), deviceRules(ctx.config.limits), NOW);
      return { ctx, built: await validRequest('image/png', opts) };
    case 'ip_limit':
      for (let i = 0; i < ctx.config.limits.ipPerMin; i++) ctx.limiter.hit(ipKey(p.ip), ipRules(ctx.config.limits), NOW);
      return { ctx, built: await validRequest('image/png', opts) };
    case 'blocked_ip':
      for (let i = 0; i < ctx.config.limits.strikesIp; i++) ctx.strikes.strike(ipKey(p.ip), NOW);
      return { ctx, built: await validRequest('image/png', opts) };
    case 'blocked_device':
      for (let i = 0; i < ctx.config.limits.strikesDevice; i++) ctx.strikes.strike(deviceKey(DEVICE_ID), NOW);
      return { ctx, built: await validRequest('image/png', opts) };
    case 'bad_content_type':
      return { ctx, built: buildRequest({ ...opts, contentType: 'text/plain', body: p.junk }) };
    case 'oversize_header':
      return {
        ctx,
        built: buildRequest({
          ...opts,
          contentType: 'multipart/form-data; boundary=x',
          contentLength: String(MULTIPART_CAP + 1 + p.extra),
          body: p.junk,
        }),
      };
    case 'oversize_stream':
      return {
        ctx,
        built: buildRequest({
          ...opts,
          contentType: 'multipart/form-data; boundary=x',
          body: new Uint8Array(MULTIPART_CAP + 1 + p.extra),
        }),
      };
    case 'bad_magic': {
      const junk = sniffImageType(p.junk) === null ? p.junk : Uint8Array.from([0, ...p.junk]);
      return { ctx, built: await multipartRequest([{ name: 'image', value: junk, type: 'image/png' }], opts) };
    }
    case 'two_images':
      return { ctx, built: await multipartRequest([pngPart, pngPart], opts) };
    case 'extra_field':
      return { ctx, built: await multipartRequest([pngPart, { name: 'note', value: p.garbage }], opts) };
    case 'json_extra_key': {
      const body = new TextEncoder().encode(JSON.stringify({ image: Buffer.from(png).toString('base64'), note: p.garbage }));
      return { ctx, built: buildRequest({ ...opts, contentType: 'application/json', body }) };
    }
    case 'kill_switch':
    case 'budget_zero':
      return { ctx, built: await validRequest('image/png', opts) };
  }
}

describe('runGate — properties', () => {
  it('P-ORDER-1: any failing request is rejected with a fixed code and never reserves budget', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...SCENARIOS), paramsArb, async (name, params) => {
        const { ctx, built } = await buildScenario(name, params);
        const result = rejected(await runGate(built.request, ctx.deps));
        expect(ERROR_CODES).toContain(result.code);
        expect({ status: result.status, code: result.code }).toEqual(EXPECTED[name]);
        // Nothing reached the point just before the model call.
        expect(ctx.budget.reservedUsd).toBe(0);
      }),
      { numRuns: 150 },
    );
  });

  it('P-ORDER-2: a request that fails at G5..G9 counted exactly once on the IP and device keys', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...COUNTED_SCENARIOS), paramsArb, async (name, params) => {
        const { ctx, built } = await buildScenario(name, params);
        expect(ctx.limiter.storedCount(ipKey(params.ip))).toBe(0);
        expect(ctx.limiter.storedCount(deviceKey(DEVICE_ID))).toBe(0);
        rejected(await runGate(built.request, ctx.deps));
        expect(ctx.limiter.storedCount(ipKey(params.ip))).toBe(1);
        expect(ctx.limiter.storedCount(deviceKey(DEVICE_ID))).toBe(1);
      }),
      { numRuns: 100 },
    );
  });

  it('P-ORDER-3: with AI_DISABLED=1 every request gets 503 and the body is never read', async () => {
    const tokenArb = fc.oneof(fc.constant(null), fc.constant('x'), fc.constant(validToken()), fc.stringMatching(/^[A-Za-z0-9._-]{0,50}$/));
    const typeArb = fc.constantFrom('multipart/form-data; boundary=x', 'application/json', 'text/plain', null);
    await fc.assert(
      fc.asyncProperty(tokenArb, typeArb, fc.uint8Array({ maxLength: 300 }), async (token, contentType, body) => {
        const ctx = makeCtx({ AI_DISABLED: '1' });
        const built = buildRequest({ token, contentType, body });
        const result = rejected(await runGate(built.request, ctx.deps));
        expect(result.status).toBe(503);
        expect(result.code).toBe('ai_unavailable');
        expect(result.strike).toBe(false);
        expect(built.reads()).toBe(0);
        expect(ctx.limiter.size).toBe(0);
      }),
    );
  });

  it('P-SNIFF-2: bytes without a known signature get 415, even when the MIME claims PNG', async () => {
    const noSignature = fc.uint8Array({ maxLength: 300 }).filter((b) => sniffImageType(b) === null);
    await fc.assert(
      fc.asyncProperty(noSignature, fc.constantFrom('image/png', 'image/jpeg', 'image/webp'), async (bytes, claimed) => {
        const ctx = makeCtx();
        const built = await multipartRequest([{ name: 'image', value: bytes, type: claimed }]);
        const result = rejected(await runGate(built.request, ctx.deps));
        expect({ status: result.status, code: result.code }).toEqual({ status: 415, code: 'unsupported_type' });
        expect(ctx.budget.reservedUsd).toBe(0);
      }),
      { numRuns: 60 },
    );
  });

  it('P-SNIFF-3: an allowed declared MIME that differs from the sniffed type gets 415', async () => {
    const types: SniffedType[] = ['image/jpeg', 'image/png', 'image/webp'];
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...types),
        fc.constantFrom(...types, 'image/gif'),
        fc.integer({ min: 0, max: 200 }),
        async (actual, declared, extra) => {
          const ctx = makeCtx();
          const built = await multipartRequest([{ name: 'image', value: imageBytes(actual, extra), type: declared }]);
          const result = await runGate(built.request, ctx.deps);
          if (declared === actual) {
            expect(passed(result).image.mediaType).toBe(actual);
          } else {
            const r = rejected(result);
            expect({ status: r.status, code: r.code }).toEqual({ status: 415, code: 'unsupported_type' });
            expect(ctx.budget.reservedUsd).toBe(0);
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  it('P-SIZE-1: a body over the cap gets 413; a valid image up to 2 MB is never a 413', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 20_000 }), fc.boolean(), async (extra, withHeader) => {
        const ctx = makeCtx();
        const length = MULTIPART_CAP + extra;
        const built = buildRequest({
          contentType: 'multipart/form-data; boundary=x',
          ...(withHeader ? { contentLength: String(length) } : {}),
          body: new Uint8Array(length),
        });
        const result = rejected(await runGate(built.request, ctx.deps));
        expect({ status: result.status, code: result.code }).toEqual({ status: 413, code: 'too_large' });
        expect(ctx.budget.reservedUsd).toBe(0);
      }),
      { numRuns: 10 },
    );

    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 300_000 }), fc.constantFrom<SniffedType>('image/jpeg', 'image/png', 'image/webp'), async (extra, type) => {
        const { request } = await multipartRequest([{ name: 'image', value: imageBytes(type, extra), type }]);
        const result = await runGate(request, makeCtx().deps);
        expect(result.ok).toBe(true);
      }),
      { numRuns: 20 },
    );
  });

  it('P-ONE-1: 0 or 2+ images, extra fields, or extra JSON keys get 400 and never reserve budget', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 3 }), async (files, fields) => {
        fc.pre(files !== 1 || fields !== 0);
        const parts: Part[] = [];
        for (let i = 0; i < files; i++) parts.push({ name: 'image', value: imageBytes('image/png'), type: 'image/png' });
        for (let i = 0; i < fields; i++) parts.push({ name: `extra${i}`, value: 'x' });
        const ctx = makeCtx();
        const built = await multipartRequest(parts);
        const result = rejected(await runGate(built.request, ctx.deps));
        expect({ status: result.status, code: result.code }).toEqual({ status: 400, code: 'bad_request' });
        expect(ctx.budget.reservedUsd).toBe(0);
      }),
      { numRuns: 40 },
    );

    const b64 = Buffer.from(imageBytes('image/png')).toString('base64');
    await fc.assert(
      fc.asyncProperty(fc.uniqueArray(fc.stringMatching(/^[a-z]{1,8}$/), { minLength: 1, maxLength: 3 }), async (names) => {
        fc.pre(!(names.length === 1 && names[0] === 'image'));
        const object: Record<string, string> = {};
        for (const name of names) object[name] = b64;
        const ctx = makeCtx();
        const { request } = buildRequest({ contentType: 'application/json', body: new TextEncoder().encode(JSON.stringify(object)) });
        const result = rejected(await runGate(request, ctx.deps));
        expect({ status: result.status, code: result.code }).toEqual({ status: 400, code: 'bad_request' });
        expect(ctx.budget.reservedUsd).toBe(0);
      }),
      { numRuns: 40 },
    );
  });
});
