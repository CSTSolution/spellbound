/**
 * Tests for POST /api/device (SNAP-8, SNAP-15.4).
 */

import { describe, expect, it } from 'vitest';
import { verifyToken } from '../guards/device-token.js';
import { NOW_SEC, TEST_SECRET, deviceRequest, makeHarness } from '../test-support.js';

describe('POST /api/device', () => {
  it('happy path: returns a token that verifyToken accepts, and nothing else', async () => {
    const h = makeHarness();
    const res = await h.app.fetch(deviceRequest());
    expect(res.status).toBe(200);
    const body: unknown = await res.json();
    expect(Object.keys(body as object)).toEqual(['token']);
    const token = (body as { token: string }).token;
    expect(verifyToken(token, TEST_SECRET, NOW_SEC).ok).toBe(true);

    const lines = h.requestLogs();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ route: '/api/device', status: 200, verdict: 'ok' });
    expect(h.lines.join('\n')).not.toContain(token);
    expect(h.lines.join('\n')).not.toContain('203.0.113.7');
  });

  it('two calls give two different tokens', async () => {
    const h = makeHarness();
    const a = (await (await h.app.fetch(deviceRequest())).json()) as { token: string };
    const b = (await (await h.app.fetch(deviceRequest())).json()) as { token: string };
    expect(a.token).not.toBe(b.token);
  });

  it('error path: the 6th call in an hour is 429 with Retry-After', async () => {
    const h = makeHarness();
    for (let i = 0; i < 5; i += 1) expect((await h.app.fetch(deviceRequest())).status).toBe(200);

    const sixth = await h.app.fetch(deviceRequest());
    expect(sixth.status).toBe(429);
    expect(Number(sixth.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(await sixth.json()).toEqual({ error: 'rate_limited' });

    // Still blocked 59 minutes later (same hour window), and another IP is not affected.
    h.clock.now += 59 * 60_000;
    expect((await h.app.fetch(deviceRequest())).status).toBe(429);
    expect((await h.app.fetch(deviceRequest('198.51.100.2'))).status).toBe(200);
  });

  it('error path: a missing or short secret returns 503 and the server keeps answering', async () => {
    for (const secret of [undefined, 'too-short']) {
      const h = makeHarness({ DEVICE_TOKEN_SECRET: secret });
      const res = await h.app.fetch(deviceRequest());
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: 'ai_unavailable' });
    }
  });

  it('does not read X-Forwarded-For: rotating it does not evade the limit', async () => {
    const h = makeHarness();
    for (let i = 0; i < 5; i += 1) {
      const req = deviceRequest();
      req.headers.set('x-forwarded-for', `10.0.0.${i}`);
      expect((await h.app.fetch(req)).status).toBe(200);
    }
    const req = deviceRequest();
    req.headers.set('x-forwarded-for', '10.9.9.9');
    expect((await h.app.fetch(req)).status).toBe(429);
  });

  it('unknown routes get a JSON 404 with a fixed code', async () => {
    const h = makeHarness();
    const res = await h.app.fetch(new Request('http://test.local/api/nothing', { method: 'POST' }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'bad_request' });
  });
});
