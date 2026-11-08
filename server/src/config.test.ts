import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { DEFAULT_BUDGET_FILE, DEFAULT_LIMITS, parseConfig, parseWorkerUrl, type EnvLike } from './config.js';

const SECRET = 's'.repeat(32);

const GOOD: EnvLike = {
  ANTHROPIC_API_KEY: 'test-key-not-real',
  DEVICE_TOKEN_SECRET: SECRET,
  AI_DAILY_BUDGET_USD: '5',
  AI_PRICE_IN_USD_PER_MTOK: '1',
  AI_PRICE_OUT_USD_PER_MTOK: '5',
};

describe('parseConfig', () => {
  it('accepts a complete env', () => {
    const c = parseConfig(GOOD);
    expect(c.aiAvailable).toBe(true);
    expect(c.tokensAvailable).toBe(true);
    expect(c.aiDisabled).toBe(false);
    expect(c.dailyBudgetUsd).toBe(5);
    expect(c.budgetFile).toBe(DEFAULT_BUDGET_FILE);
    expect(c.limits).toEqual(DEFAULT_LIMITS);
    expect(c.port).toBe(3001);
    expect(c.host).toBe('127.0.0.1');
  });

  it('BUDGET_FILE defaults to server/data/budget.json', () => {
    expect(DEFAULT_BUDGET_FILE).toBe('server/data/budget.json');
    expect(parseConfig({ ...GOOD, BUDGET_FILE: '  ' }).budgetFile).toBe('server/data/budget.json');
    expect(parseConfig({ ...GOOD, BUDGET_FILE: '/var/lib/sb/b.json' }).budgetFile).toBe('/var/lib/sb/b.json');
  });

  it('missing key means AI unavailable', () => {
    expect(parseConfig({ ...GOOD, ANTHROPIC_API_KEY: undefined }).aiAvailable).toBe(false);
    expect(parseConfig({ ...GOOD, ANTHROPIC_API_KEY: '   ' }).aiAvailable).toBe(false);
  });

  it('missing secret means tokens unavailable', () => {
    const c = parseConfig({ ...GOOD, DEVICE_TOKEN_SECRET: undefined });
    expect(c.tokensAvailable).toBe(false);
    expect(c.aiAvailable).toBe(true);
  });

  it('short secret means tokens unavailable', () => {
    expect(parseConfig({ ...GOOD, DEVICE_TOKEN_SECRET: 's'.repeat(31) }).tokensAvailable).toBe(false);
    expect(parseConfig({ ...GOOD, DEVICE_TOKEN_SECRET: 's'.repeat(32) }).tokensAvailable).toBe(true);
  });

  it('AI_DISABLED=1 sets the kill switch; other values do not', () => {
    expect(parseConfig({ ...GOOD, AI_DISABLED: '1' }).aiDisabled).toBe(true);
    expect(parseConfig({ ...GOOD, AI_DISABLED: '0' }).aiDisabled).toBe(false);
    expect(parseConfig({ ...GOOD, AI_DISABLED: 'true' }).aiDisabled).toBe(false);
    expect(parseConfig({ ...GOOD, AI_DISABLED: '' }).aiDisabled).toBe(false);
  });

  it('bad budget numbers mean AI unavailable', () => {
    for (const bad of ['', 'abc', '0', '-1', 'NaN', 'Infinity', '1e999']) {
      expect(parseConfig({ ...GOOD, AI_DAILY_BUDGET_USD: bad }).aiAvailable).toBe(false);
    }
  });

  it('missing or bad prices mean AI unavailable', () => {
    expect(parseConfig({ ...GOOD, AI_PRICE_IN_USD_PER_MTOK: undefined }).aiAvailable).toBe(false);
    expect(parseConfig({ ...GOOD, AI_PRICE_OUT_USD_PER_MTOK: undefined }).aiAvailable).toBe(false);
    expect(parseConfig({ ...GOOD, AI_PRICE_IN_USD_PER_MTOK: 'x' }).aiAvailable).toBe(false);
    expect(parseConfig({ ...GOOD, AI_PRICE_OUT_USD_PER_MTOK: '0' }).aiAvailable).toBe(false);
  });

  it('applies limit overrides and ignores bad ones', () => {
    const c = parseConfig({
      ...GOOD,
      LIMIT_DEVICE_PER_MIN: '7',
      LIMIT_IP_PER_DAY: '99',
      LIMIT_DEVICE_PER_DAY: '-4',
      LIMIT_IP_PER_MIN: 'many',
      LIMIT_MAX_KEYS: '0',
    });
    expect(c.limits.devicePerMin).toBe(7);
    expect(c.limits.ipPerDay).toBe(99);
    expect(c.limits.devicePerDay).toBe(DEFAULT_LIMITS.devicePerDay);
    expect(c.limits.ipPerMin).toBe(DEFAULT_LIMITS.ipPerMin);
    expect(c.limits.maxKeys).toBe(DEFAULT_LIMITS.maxKeys);
  });

  it('reads PORT and HOST, with safe fallbacks', () => {
    const c = parseConfig({ ...GOOD, PORT: '8080', HOST: '127.0.0.1' });
    expect(c.port).toBe(8080);
    expect(c.host).toBe('127.0.0.1');
    expect(parseConfig({ ...GOOD, PORT: '99999' }).port).toBe(3001);
    expect(parseConfig({ ...GOOD, PORT: 'x' }).port).toBe(3001);
  });

  it('an empty env gives a closed config and does not throw', () => {
    const c = parseConfig({});
    expect(c.aiAvailable).toBe(false);
    expect(c.tokensAvailable).toBe(false);
  });
});

describe('parseConfig — voice', () => {
  it('has safe defaults', () => {
    const c = parseConfig(GOOD);
    expect(c.voiceDisabled).toBe(false);
    expect(c.voiceWorkerUrl).toBe('');
    expect(c.voiceDailySynthCap).toBe(2000);
    expect(c.voiceCacheMaxFiles).toBe(5000);
    expect(c.voiceCacheDir).toBe('server/data/voice');
    expect(c.limits.sayDevicePerMin).toBe(30);
    expect(c.limits.sayDevicePerDay).toBe(300);
    expect(c.limits.sayIpPerMin).toBe(60);
    expect(c.limits.sayIpPerDay).toBe(1000);
  });

  it('VOICE_DISABLED=1 sets the switch; other values do not', () => {
    expect(parseConfig({ ...GOOD, VOICE_DISABLED: '1' }).voiceDisabled).toBe(true);
    for (const v of ['0', 'true', '', ' ']) expect(parseConfig({ ...GOOD, VOICE_DISABLED: v }).voiceDisabled).toBe(false);
  });

  it('bad numbers fall back to the defaults', () => {
    const c = parseConfig({
      ...GOOD,
      VOICE_DAILY_SYNTH_CAP: '-1',
      VOICE_CACHE_MAX_FILES: 'lots',
      LIMIT_SAY_DEVICE_PER_MIN: '0',
      LIMIT_SAY_IP_PER_DAY: '1e3',
      VOICE_CACHE_DIR: '  ',
    });
    expect(c.voiceDailySynthCap).toBe(2000);
    expect(c.voiceCacheMaxFiles).toBe(5000);
    expect(c.limits.sayDevicePerMin).toBe(30);
    expect(c.limits.sayIpPerDay).toBe(1000);
    expect(c.voiceCacheDir).toBe('server/data/voice');
  });

  it('applies good overrides', () => {
    const c = parseConfig({
      ...GOOD,
      VOICE_DAILY_SYNTH_CAP: '5',
      VOICE_CACHE_MAX_FILES: '9',
      VOICE_CACHE_DIR: '/tmp/v',
      LIMIT_SAY_DEVICE_PER_MIN: '2',
    });
    expect(c.voiceDailySynthCap).toBe(5);
    expect(c.voiceCacheMaxFiles).toBe(9);
    expect(c.voiceCacheDir).toBe('/tmp/v');
    expect(c.limits.sayDevicePerMin).toBe(2);
  });

  it('accepts only a loopback http worker URL', () => {
    expect(parseWorkerUrl('http://127.0.0.1:8790')).toBe('http://127.0.0.1:8790');
    expect(parseWorkerUrl('http://localhost:8790')).toBe('http://localhost:8790');
    expect(parseWorkerUrl('http://[::1]:8790')).toBe('http://[::1]:8790');
    expect(parseConfig({ ...GOOD, VOICE_WORKER_URL: 'http://127.0.0.1:8790' }).voiceWorkerUrl).toBe(
      'http://127.0.0.1:8790',
    );
    for (const bad of [
      'http://evil.example',
      'https://127.0.0.1',
      'http://127.0.0.1.evil.example',
      'http://127.0.0.1@evil.example',
      'http://user:pw@127.0.0.1:8790',
      'file:///x',
      'not a url',
      '',
      '   ',
    ]) {
      expect(parseWorkerUrl(bad)).toBe('');
      expect(parseConfig({ ...GOOD, VOICE_WORKER_URL: bad }).voiceWorkerUrl).toBe('');
    }
    expect(parseWorkerUrl(undefined)).toBe('');
  });
});

describe('parseConfig — properties', () => {
  const KEYS = [
    'ANTHROPIC_API_KEY',
    'DEVICE_TOKEN_SECRET',
    'AI_DISABLED',
    'AI_DAILY_BUDGET_USD',
    'AI_PRICE_IN_USD_PER_MTOK',
    'AI_PRICE_OUT_USD_PER_MTOK',
    'BUDGET_FILE',
    'PORT',
    'HOST',
    'LIMIT_DEVICE_PER_MIN',
    'LIMIT_MAX_KEYS',
  ] as const;

  const numberish = fc.oneof(fc.string(), fc.double().map(String), fc.integer().map(String));
  const envArb = fc.record(
    Object.fromEntries(KEYS.map((k) => [k, fc.option(numberish, { nil: undefined })])) as Record<
      (typeof KEYS)[number],
      fc.Arbitrary<string | undefined>
    >,
  );

  it('never throws and never marks AI available unless key, budget and prices are valid', () => {
    fc.assert(
      fc.property(envArb, (raw) => {
        const env: EnvLike = raw;
        const c = parseConfig(env);
        if (c.aiAvailable) {
          expect((env['ANTHROPIC_API_KEY'] ?? '').trim()).not.toBe('');
          for (const k of ['AI_DAILY_BUDGET_USD', 'AI_PRICE_IN_USD_PER_MTOK', 'AI_PRICE_OUT_USD_PER_MTOK']) {
            const n = Number((env[k] ?? '').trim());
            expect(env[k]?.trim()).not.toBe('');
            expect(Number.isFinite(n) && n > 0).toBe(true);
          }
          expect(c.dailyBudgetUsd).toBeGreaterThan(0);
          expect(c.priceInPerMTok).toBeGreaterThan(0);
          expect(c.priceOutPerMTok).toBeGreaterThan(0);
        }
        expect(c.port).toBeGreaterThan(0);
        expect(c.port).toBeLessThanOrEqual(65535);
        for (const v of Object.values(c.limits)) expect(v).toBeGreaterThan(0);
      }),
    );
  });
});
