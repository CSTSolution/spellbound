/**
 * Tests for gate-say.ts (steps S0 to S5). Property: P10.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { parseConfig } from '../config.js';
import { issueToken } from './device-token.js';
import { deviceKey, ipKey } from './gate.js';
import { runSayGate, type SayGateDeps, type SayGateResult } from './gate-say.js';
import { RateLimiter, deviceRules, ipRules } from './rate-limiter.js';
import { StrikeBlocker } from './strikes.js';

const SECRET = 'gate-test-secret-gate-test-secret-12345';
const NOW = 1_700_000_000_000;
const NOW_SEC = Math.floor(NOW / 1000);
const IP = '203.0.113.7';
const DEVICE = new Uint8Array(16).fill(4);

const ENV: Record<string, string> = {
  ANTHROPIC_API_KEY: 'test-key-not-a-real-key',
  DEVICE_TOKEN_SECRET: SECRET,
  AI_DAILY_BUDGET_USD: '10',
  AI_PRICE_IN_USD_PER_MTOK: '1',
  AI_PRICE_OUT_USD_PER_MTOK: '5',
};

function ctx(env: Record<string, string | undefined> = {}) {
  const config = parseConfig({ ...ENV, ...env });
  const limiter = new RateLimiter({ maxKeys: config.limits.maxKeys });
  const strikes = new StrikeBlocker({
    maxKeys: config.limits.maxKeys,
    deviceThreshold: config.limits.strikesDevice,
    ipThreshold: config.limits.strikesIp,
  });
  const deps: SayGateDeps = { config, now: () => NOW, limiter, strikes };
  return { config, limiter, strikes, deps };
}

const token = (): string => issueToken(DEVICE, SECRET, NOW_SEC);

function req(query: string, opts: { token?: string | null; ip?: string } = {}) {
  const headers = new Headers({ 'x-client-ip': opts.ip ?? IP });
  const t = opts.token === undefined ? token() : opts.token;
  if (t !== null) headers.set('authorization', `Bearer ${t}`);
  return { url: `http://test.local/api/say${query}`, headers };
}

function rejected(r: SayGateResult) {
  if (r.ok) throw new Error('expected a rejection');
  return r;
}

describe('runSayGate', () => {
  it('passes a valid request', () => {
    const { deps } = ctx();
    const r = runSayGate(req('?word=ghost'), deps);
    expect(r).toMatchObject({ ok: true, word: 'ghost', ip: IP });
  });

  it('S0: kill switches answer 503 before the token', () => {
    for (const env of [{ AI_DISABLED: '1' }, { VOICE_DISABLED: '1' }]) {
      const { deps } = ctx(env);
      const r = rejected(runSayGate(req('?word=ghost', { token: null }), deps));
      expect(r).toMatchObject({ status: 503, code: 'voice_unavailable', verdict: 'kill_switch', strike: false });
    }
  });

  it('S0: no usable secret is 503 not_configured', () => {
    const { deps } = ctx({ DEVICE_TOKEN_SECRET: 'short' });
    expect(rejected(runSayGate(req('?word=ghost'), deps))).toMatchObject({ status: 503, verdict: 'not_configured' });
  });

  it('S0: AI being unconfigured does not matter for /api/say', () => {
    const { deps } = ctx({ ANTHROPIC_API_KEY: undefined });
    expect(runSayGate(req('?word=ghost'), deps).ok).toBe(true);
  });

  it('S2: a blocked IP is 429 before the token is read', () => {
    const { deps, strikes } = ctx();
    for (let i = 0; i < 10; i += 1) strikes.strike(ipKey(IP), NOW);
    const r = rejected(runSayGate(req('?word=ghost', { token: null }), deps));
    expect(r).toMatchObject({ status: 429, verdict: 'blocked_ip', strike: false });
    expect(r.retryAfterSec).toBeGreaterThan(0);
  });

  it('S3: no or bad token is 401 with a strike, before the input check', () => {
    const { deps, limiter } = ctx();
    expect(rejected(runSayGate(req('?word=BAD', { token: null }), deps))).toMatchObject({
      status: 401,
      verdict: 'no_token',
      strike: true,
    });
    expect(rejected(runSayGate(req('?word=ghost', { token: 'sb1.junk.1.junk' }), deps))).toMatchObject({
      status: 401,
      verdict: 'bad_token',
    });
    expect(limiter.storedCount(`say:${ipKey(IP)}`)).toBe(2);
  });

  it('S3: a blocked device is 429 before the input check', () => {
    const { deps, strikes } = ctx();
    for (let i = 0; i < 5; i += 1) strikes.strike(deviceKey(DEVICE), NOW);
    expect(rejected(runSayGate(req('?word=BAD'), deps))).toMatchObject({ status: 429, verdict: 'blocked_device' });
  });

  it('S4: any input that is not exactly one valid `word` is 400 with a strike', () => {
    const { deps } = ctx();
    const bad = [
      '',
      '?',
      '?word',
      '?word=',
      '?word=Cat',
      '?word=ca%20t',
      '?word=cat%0a',
      '?word=cat&word=dog',
      '?word=cat&word=cat',
      '?word=cat&x=1',
      '?Word=cat',
      '?x=cat',
      '?word=%2e%2e',
      '?word=shit',
      `?word=${'a'.repeat(21)}`,
      '?word=it%27s',
    ];
    for (const q of bad) {
      const r = rejected(runSayGate(req(q), deps));
      expect(r, q).toMatchObject({ status: 400, code: 'bad_request', verdict: 'bad_word', strike: true });
      expect(r.deviceId).toBeDefined();
    }
  });

  it('S4 comes before S5: a bad word is not counted', () => {
    const { deps, limiter } = ctx();
    runSayGate(req('?word=BAD'), deps);
    expect(limiter.storedCount(`say:${deviceKey(DEVICE)}`)).toBe(0);
  });

  it('S5: the device limit boundary (per minute)', () => {
    const { deps } = ctx({ LIMIT_SAY_DEVICE_PER_MIN: '3' });
    for (let i = 0; i < 3; i += 1) expect(runSayGate(req('?word=ghost'), deps).ok).toBe(true);
    const r = rejected(runSayGate(req('?word=ghost'), deps));
    expect(r).toMatchObject({ status: 429, code: 'rate_limited', verdict: 'device_limit', strike: false });
    expect(r.retryAfterSec).toBeGreaterThan(0);
  });

  it('S5: the IP limit applies across devices', () => {
    const { deps } = ctx({ LIMIT_SAY_IP_PER_MIN: '2' });
    const other = issueToken(new Uint8Array(16).fill(8), SECRET, NOW_SEC);
    expect(runSayGate(req('?word=ghost'), deps).ok).toBe(true);
    expect(runSayGate(req('?word=ghost', { token: other }), deps).ok).toBe(true);
    expect(rejected(runSayGate(req('?word=ghost'), deps))).toMatchObject({ verdict: 'ip_limit' });
  });

  it('the /api/wordlist counters never change', () => {
    const { deps, limiter } = ctx();
    runSayGate(req('?word=ghost'), deps);
    expect(limiter.storedCount(ipKey(IP))).toBe(0);
    expect(limiter.storedCount(deviceKey(DEVICE))).toBe(0);
    expect(limiter.storedCount(`say:${ipKey(IP)}`)).toBe(1);
    expect(limiter.storedCount(`say:${deviceKey(DEVICE)}`)).toBe(1);
  });

  it('the photo limits do not limit /api/say', () => {
    const { deps, limiter, config } = ctx();
    for (let i = 0; i < 20; i += 1) limiter.hit(deviceKey(DEVICE), deviceRules(config.limits), NOW);
    for (let i = 0; i < 60; i += 1) limiter.hit(ipKey(IP), ipRules(config.limits), NOW);
    expect(runSayGate(req('?word=ghost'), deps).ok).toBe(true);
  });
});

describe('runSayGate — P10 every valid call counts', () => {
  it('after max calls in a window the next is 429, whatever the word', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 8 }),
        fc.array(fc.constantFrom('cat', 'dog', 'ghost', 'moon'), { minLength: 9, maxLength: 12 }),
        (max, words) => {
          const { deps, limiter } = ctx({ LIMIT_SAY_DEVICE_PER_MIN: String(max) });
          words.forEach((w, i) => {
            const r = runSayGate(req(`?word=${w}`), deps);
            if (i < max) expect(r.ok).toBe(true);
            else expect(rejected(r)).toMatchObject({ status: 429, verdict: 'device_limit' });
          });
          expect(limiter.storedCount(deviceKey(DEVICE))).toBe(0);
          expect(limiter.storedCount(ipKey(IP))).toBe(0);
        },
      ),
    );
  });
});
