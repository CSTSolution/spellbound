import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { createJsonLogger, hashId, redact, type LogEntry } from './log.js';

const TEST_KEY = 'sk-ant-api03-TESTTESTTESTTESTTEST';
const TEST_SECRET = 'unit-test-secret-unit-test-secret-1234';
const TEST_TOKEN = 'sb1.AAAAAAAAAAAAAAAAAAAAAA.1999999999.c2lnbmF0dXJl';

describe('redact', () => {
  it('removes the key pattern, the configured secrets and tokens', () => {
    const text = `a ${TEST_KEY} b ${TEST_SECRET} c ${TEST_TOKEN} d`;
    const out = redact(text, [TEST_SECRET]);
    expect(out).not.toContain(TEST_KEY);
    expect(out).not.toContain(TEST_SECRET);
    expect(out).not.toContain(TEST_TOKEN);
    expect(out).toContain('[redacted]');
  });

  it('removes a configured secret that matches no pattern', () => {
    expect(redact('hello plain-secret-value', ['plain-secret-value'])).toBe('hello [redacted]');
  });

  it('ignores empty secrets and leaves normal text alone', () => {
    expect(redact('cat dog', [''])).toBe('cat dog');
  });
});

describe('hashId', () => {
  it('is 12 hex chars and stable', () => {
    const h = hashId(TEST_SECRET, 'device', 'abc');
    expect(h).toMatch(/^[0-9a-f]{12}$/);
    expect(hashId(TEST_SECRET, 'device', 'abc')).toBe(h);
  });

  it('depends on secret, label and value', () => {
    const base = hashId(TEST_SECRET, 'device', 'abc');
    expect(hashId('another-secret-another-secret-12345', 'device', 'abc')).not.toBe(base);
    expect(hashId(TEST_SECRET, 'ip', 'abc')).not.toBe(base);
    expect(hashId(TEST_SECRET, 'device', 'abd')).not.toBe(base);
  });

  it('property: always 12 hex chars and never contains the raw value', () => {
    fc.assert(
      fc.property(fc.ipV4(), (ip) => {
        const h = hashId(TEST_SECRET, 'ip', ip);
        expect(h).toMatch(/^[0-9a-f]{12}$/);
        expect(h).not.toContain(ip);
      }),
    );
  });
});

describe('createJsonLogger', () => {
  const entry = (over: Partial<LogEntry> = {}): LogEntry => ({
    ts: '2026-11-08T00:00:00.000Z',
    route: '/api/wordlist',
    status: 200,
    verdict: 'ok',
    deviceHash: 'none',
    ipHash: hashId(TEST_SECRET, 'ip', '203.0.113.7'),
    inTok: 10,
    outTok: 5,
    costUsd: 0.001,
    latencyMs: 12,
    stopReason: 'end_turn',
    ...over,
  });

  it('writes one parseable JSON line with the SNAP-13.1 fields', () => {
    const lines: string[] = [];
    const log = createJsonLogger({ write: (l) => lines.push(l), secrets: [TEST_SECRET] });
    log.request(entry());
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0] ?? '') as Record<string, unknown>;
    for (const f of [
      'ts', 'route', 'status', 'verdict', 'deviceHash', 'ipHash',
      'inTok', 'outTok', 'costUsd', 'latencyMs', 'stopReason',
    ]) {
      expect(parsed).toHaveProperty(f);
    }
  });

  it('never contains the raw IP, the key, the secret or a token', () => {
    const lines: string[] = [];
    const log = createJsonLogger({ write: (l) => lines.push(l), secrets: [TEST_SECRET] });
    log.request(entry({ verdict: `oops ${TEST_KEY} ${TEST_SECRET} ${TEST_TOKEN}` }));
    log.error('budget_write_failed', { detail: TEST_KEY });
    const all = lines.join('\n');
    expect(all).not.toContain('203.0.113.7');
    expect(all).not.toContain(TEST_KEY);
    expect(all).not.toContain(TEST_SECRET);
    expect(all).not.toContain(TEST_TOKEN);
  });

  it('writes info and error events as JSON with a level', () => {
    const lines: string[] = [];
    const log = createJsonLogger({ write: (l) => lines.push(l) });
    log.info('startup', { port: 3001, aiAvailable: false });
    log.error('boom');
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({ level: 'info', event: 'startup', port: 3001 });
    expect(JSON.parse(lines[1] ?? '')).toMatchObject({ level: 'error', event: 'boom' });
  });
});

describe('createJsonLogger — cache field (/api/say)', () => {
  const sayEntry = (cache?: 'hit' | 'miss' | 'none'): LogEntry => ({
    ts: '2026-11-08T00:00:00.000Z',
    route: '/api/say',
    status: 200,
    verdict: 'ok',
    deviceHash: 'none',
    ipHash: hashId(TEST_SECRET, 'ip', '203.0.113.7'),
    inTok: 0,
    outTok: 0,
    costUsd: 0,
    latencyMs: 3,
    stopReason: 'none',
    ...(cache !== undefined ? { cache } : {}),
  });

  it('writes the cache field next to the usual fields', () => {
    for (const cache of ['hit', 'miss', 'none'] as const) {
      const lines: string[] = [];
      const log = createJsonLogger({ write: (l) => lines.push(l), secrets: [TEST_SECRET] });
      log.request(sayEntry(cache));
      expect(lines).toHaveLength(1);
      const parsed = JSON.parse(lines[0] ?? '') as Record<string, unknown>;
      expect(parsed['cache']).toBe(cache);
      for (const f of ['ts', 'route', 'status', 'verdict', 'deviceHash', 'ipHash', 'latencyMs']) {
        expect(parsed).toHaveProperty(f);
      }
    }
  });

  it('omits the field when it is not set, and still redacts secrets', () => {
    const lines: string[] = [];
    const log = createJsonLogger({ write: (l) => lines.push(l), secrets: [TEST_SECRET] });
    log.request({ ...sayEntry(), verdict: `x ${TEST_SECRET}` });
    const parsed = JSON.parse(lines[0] ?? '') as Record<string, unknown>;
    expect(parsed).not.toHaveProperty('cache');
    expect(lines[0]).not.toContain(TEST_SECRET);
  });
});
