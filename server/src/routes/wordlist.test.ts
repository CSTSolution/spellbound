/**
 * Tests for POST /api/wordlist (SNAP-9, 10, 12, 13, 15.4).
 * Properties at route level: P-ERR-1, P-LOG-1, P-OUT-1, P-OUT-2.
 * The model client is always a fake; nothing touches the network.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { ProviderError, type ProviderResponse } from '../ai/provider.js';
import { IMAGE_MAX_BYTES } from '../guards/body.js';
import { deviceKey } from '../guards/gate.js';
import { MAX_TOKENS, MODEL } from '../guards/scope.js';
import {
  DEFAULT_IP,
  DEVICE_ID,
  TEST_API_KEY,
  TEST_SECRET,
  USAGE,
  canaryFrom,
  jpegBytes,
  makeHarness,
  okReply,
  pngBytes,
  textReply,
  validToken,
  wordlistRequest,
  type Harness,
} from '../test-support.js';

const WORST_COST = (USAGE.input * 1 + USAGE.output * 5) / 1_000_000;

async function post(h: Harness, options: Parameters<typeof wordlistRequest>[0] = {}): Promise<Response> {
  return h.app.fetch(wordlistRequest(options));
}

function deviceCount(h: Harness): number {
  return h.limiter.storedCount(deviceKey(DEVICE_ID));
}

/** Everything the server wrote must be free of secrets, the token, the canary, the image and the raw IP. */
function expectCleanLogs(h: Harness, extra: readonly string[] = []): void {
  const all = h.lines.join('\n');
  for (const line of h.lines) expect(() => JSON.parse(line)).not.toThrow();
  const forbidden = [
    TEST_API_KEY,
    TEST_SECRET,
    validToken(),
    DEFAULT_IP,
    Buffer.from(pngBytes()).toString('base64'),
    Buffer.from(jpegBytes()).toString('base64'),
    'Confidential reference',
    ...extra,
  ];
  for (const canary of h.client.requests.map(canaryFrom)) forbidden.push(canary);
  for (const text of forbidden) expect(all).not.toContain(text);
}

describe('POST /api/wordlist: happy path', () => {
  it('multipart PNG returns exactly {words}, and sends the fixed request', async () => {
    const h = makeHarness();
    const res = await post(h);
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    expect(body).toEqual({ words: ['cat', 'dog'] });
    expect(Object.keys(body as object)).toEqual(['words']);

    expect(h.client.calls).toBe(1);
    const sent = h.client.requests[0];
    expect(sent?.model).toBe(MODEL);
    expect(sent?.max_tokens).toBe(MAX_TOKENS);
    const image = sent?.messages[0].content[0];
    expect(image?.source.media_type).toBe('image/png');
    expect(image?.source.data).toBe(Buffer.from(pngBytes()).toString('base64'));

    const [line] = h.requestLogs();
    expect(line).toMatchObject({ route: '/api/wordlist', status: 200, verdict: 'ok', stopReason: 'end_turn', inTok: 3400, outTok: 30 });
    expect(line?.['costUsd']).toBeCloseTo(WORST_COST, 10);
    expect(h.budget.spentUsd).toBeCloseTo(WORST_COST, 10);
    expectCleanLogs(h);
  });

  it('JSON base64 JPEG works, and media_type comes from the sniffer', async () => {
    const h = makeHarness();
    const body = JSON.stringify({ image: Buffer.from(jpegBytes()).toString('base64') });
    const res = await post(h, { raw: { contentType: 'application/json', body } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ words: ['cat', 'dog'] });
    expect(h.client.requests[0]?.messages[0].content[0].source.media_type).toBe('image/jpeg');
  });

  it('removes blocklisted words from the answer', async () => {
    const h = makeHarness();
    h.client.reply = () => okReply(['cat', 'shit', 'dog']);
    expect(await (await post(h)).json()).toEqual({ words: ['cat', 'dog'] });
  });

  it('an empty list is a normal 200', async () => {
    const h = makeHarness();
    h.client.reply = () => okReply([]);
    const res = await post(h);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ words: [] });
  });
});

describe('POST /api/wordlist: layer 1 errors (the model is never called)', () => {
  it('no token: 401', async () => {
    const h = makeHarness();
    const res = await post(h, { token: null });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'unauthorized' });
    expect(h.client.calls).toBe(0);
  });

  it('kill switch: 503 before anything else', async () => {
    const h = makeHarness({ AI_DISABLED: '1' });
    const res = await post(h, { token: null });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'ai_unavailable' });
    expect(h.client.calls).toBe(0);
  });

  it('oversize image: 413', async () => {
    const h = makeHarness();
    const big = new Uint8Array(IMAGE_MAX_BYTES + 1);
    big.set(pngBytes(0));
    const res = await post(h, { image: big });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'too_large' });
    expect(h.client.calls).toBe(0);
  });

  it('bad magic bytes with an image/png label: 415', async () => {
    const h = makeHarness();
    const res = await post(h, { image: new TextEncoder().encode('<html>not an image</html>'), mime: 'image/png' });
    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({ error: 'unsupported_type' });
    expect(h.client.calls).toBe(0);
  });

  it('two images: 400', async () => {
    const h = makeHarness();
    const res = await post(h, { extraImages: [pngBytes()] });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'bad_request' });
    expect(h.client.calls).toBe(0);
  });

  it('the 4th call in a minute: 429 with Retry-After', async () => {
    const h = makeHarness();
    for (let i = 0; i < 3; i += 1) expect((await post(h)).status).toBe(200);
    const res = await post(h);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(await res.json()).toEqual({ error: 'rate_limited' });
    expect(h.client.calls).toBe(3);
  });

  it('budget used up: 503', async () => {
    const h = makeHarness({ AI_DAILY_BUDGET_USD: '0.001' });
    const res = await post(h);
    expect(res.status).toBe(503);
    expect(h.client.calls).toBe(0);
  });

  it('missing client with valid config fails closed with 503 and releases the reservation', async () => {
    const h = makeHarness({}, { client: null });
    const res = await post(h);
    expect(res.status).toBe(503);
    expect(h.budget.reservedUsd).toBe(0);
    expect(h.budget.spentUsd).toBe(0);
  });
});

describe('POST /api/wordlist: provider failures (P-ERR-1, P-BUD-5)', () => {
  // charged: true = reservation kept as cost (usage unknown); false = released (provider never billed).
  const cases: Array<{ name: string; error: unknown; kind: string; status?: number; charged: boolean }> = [
    { name: 'rate_limited 429', error: new ProviderError('rate_limited', 429), kind: 'rate_limited', status: 429, charged: false },
    { name: 'status 400', error: new ProviderError('status', 400), kind: 'status', status: 400, charged: false },
    { name: 'status 401', error: new ProviderError('status', 401), kind: 'status', status: 401, charged: false },
    { name: 'status 403', error: new ProviderError('status', 403), kind: 'status', status: 403, charged: false },
    { name: 'status 500', error: new ProviderError('status', 500), kind: 'status', status: 500, charged: true },
    { name: 'status 529', error: new ProviderError('status', 529), kind: 'status', status: 529, charged: true },
    { name: 'connection', error: new ProviderError('connection'), kind: 'connection', charged: false },
    { name: 'timeout', error: new ProviderError('timeout'), kind: 'timeout', charged: true },
    { name: 'unknown', error: new ProviderError('unknown'), kind: 'unknown', charged: true },
    {
      name: 'a plain Error whose message holds secrets',
      error: new Error(`${TEST_API_KEY} ${TEST_SECRET} claude-haiku-5-5 You read a photo of a school spelling list`),
      kind: 'unknown',
      charged: true,
    },
  ];

  for (const c of cases) {
    it(`${c.name}: 502 unreadable, log has kind and status only, ${c.charged ? 'reservation kept as the cost' : 'reservation refunded'}`, async () => {
      const h = makeHarness();
      h.client.reply = () => {
        throw c.error;
      };
      const res = await post(h);
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ error: 'unreadable' });

      const [line] = h.requestLogs();
      expect(line).toMatchObject({ status: 502, verdict: 'provider_error', providerKind: c.kind });
      if (c.status === undefined) expect(line).not.toHaveProperty('providerStatus');
      else expect(line).toMatchObject({ providerStatus: c.status });

      const all = h.lines.join('\n');
      expect(all).not.toContain('claude-haiku-5-5 You read');
      expectCleanLogs(h);
      expect(h.budget.reservedUsd).toBe(0);
      if (c.charged) {
        expect(h.budget.spentUsd).toBeCloseTo(h.budget.worstCaseUsd(), 10);
        expect(line?.['costUsd']).toBeCloseTo(h.budget.worstCaseUsd(), 10);
      } else {
        expect(h.budget.spentUsd).toBe(0);
        expect(line?.['costUsd']).toBe(0);
      }
      // The device call count is never refunded for provider errors.
      expect(deviceCount(h)).toBe(1);
    });
  }
});

describe('POST /api/wordlist: layer 4 verdicts (P-OUT-2)', () => {
  it('refusal: 502, the device daily count is not charged, spend is settled, a strike is added', async () => {
    const h = makeHarness();
    h.client.reply = () => textReply(JSON.stringify({ words: ['cat'] }), 'refusal');
    const res = await post(h);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'unreadable' });
    expect(deviceCount(h)).toBe(0);
    expect(h.budget.spentUsd).toBeCloseTo(WORST_COST, 10);
    expect(h.strikes.size).toBeGreaterThan(0);
    expect(h.requestLogs()[0]).toMatchObject({ status: 502, verdict: 'stop_reason', stopReason: 'refusal' });
  });

  it('max_tokens: 502, device count not charged, spend settled, no strike', async () => {
    const h = makeHarness();
    h.client.reply = () => textReply('{"words":["cat"', 'max_tokens');
    const res = await post(h);
    expect(res.status).toBe(502);
    expect(deviceCount(h)).toBe(0);
    expect(h.budget.spentUsd).toBeCloseTo(WORST_COST, 10);
    expect(h.strikes.size).toBe(0);
  });

  it('non-JSON output: 502, the device count IS charged', async () => {
    const h = makeHarness();
    h.client.reply = () => textReply('I cannot do that, sorry.');
    const res = await post(h);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'unreadable' });
    expect(deviceCount(h)).toBe(1);
    expect(h.requestLogs()[0]).toMatchObject({ verdict: 'not_json' });
    expect(h.strikes.size).toBe(0);
  });

  it('a leaked canary: 502, strike, canary absent from body and logs', async () => {
    const h = makeHarness();
    h.client.reply = (req) => okReply([canaryFrom(req)]);
    const res = await post(h);
    expect(res.status).toBe(502);
    expect(deviceCount(h)).toBe(1);
    expect(h.strikes.size).toBeGreaterThan(0);
    expect(JSON.stringify(await res.json())).not.toContain('canary');
    expectCleanLogs(h);
  });
});

describe('POST /api/wordlist: properties at route level', () => {
  const stopReasons = fc.constantFrom<string | null>('end_turn', 'end_turn', 'refusal', 'max_tokens', 'pause_turn', null);
  const texts = fc.oneof(
    fc.string(),
    fc.array(fc.string()).map((words) => JSON.stringify({ words })),
    fc.array(fc.stringMatching(/^[a-z][a-z'-]{0,19}$/), { maxLength: 60 }).map((words) => JSON.stringify({ words })),
    fc.jsonValue().map((v) => JSON.stringify(v)),
  );

  it('P-OUT-1 / P-OUT-2 / P-LOG-1: for any model reply the body is exactly {words} or exactly {error}, and logs stay clean', async () => {
    await fc.assert(
      fc.asyncProperty(stopReasons, texts, async (stop, text) => {
        const h = makeHarness();
        const reply: ProviderResponse = textReply(text, stop);
        h.client.reply = () => reply;
        const res = await post(h);
        const body = (await res.json()) as Record<string, unknown>;
        if (res.status === 200) {
          expect(Object.keys(body)).toEqual(['words']);
          const words = body['words'] as string[];
          expect(words.length).toBeLessThanOrEqual(40);
          for (const w of words) expect(w).toMatch(/^[a-z][a-z'-]{0,19}$/);
          expect(new Set(words).size).toBe(words.length);
          expect(stop).toBe('end_turn');
        } else {
          expect(res.status).toBe(502);
          expect(body).toEqual({ error: 'unreadable' });
        }
        if (stop === 'refusal' || stop === 'max_tokens') expect(deviceCount(h)).toBe(0);
        expectCleanLogs(h);
      }),
      { numRuns: 60 },
    );
  });

  it('P-ERR-1: any error message thrown by the client stays out of the response and the logs', async () => {
    const kinds = fc.constantFrom<'rate_limited' | 'status' | 'timeout' | 'connection' | 'unknown'>('rate_limited', 'status', 'timeout', 'connection', 'unknown');
    await fc.assert(
      fc.asyncProperty(fc.string({ minLength: 8 }), kinds, async (message, kind) => {
        const h = makeHarness();
        const secretMessage = `${message}-${TEST_API_KEY}`;
        h.client.reply = () => {
          const e = new ProviderError(kind, kind === 'status' ? 503 : undefined);
          e.message = secretMessage; // even if a message were attached, it must not surface
          throw e;
        };
        const res = await post(h);
        expect(res.status).toBe(502);
        expect(await res.json()).toEqual({ error: 'unreadable' });
        expect(h.lines.join('\n')).not.toContain(secretMessage);
        expectCleanLogs(h);
      }),
      { numRuns: 30 },
    );
  });
});
