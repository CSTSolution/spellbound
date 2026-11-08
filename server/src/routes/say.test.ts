/**
 * Tests for GET /api/say (VOICE-4 to VOICE-8, VOICE-11.3).
 * Properties at route level: P2, P7 (route part), P9.
 * The worker is always a fake and the cache file system is in memory; nothing
 * touches the network, the real worker, Kokoro, ffmpeg or the disk.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { MAX_SAY_BYTES, checkSayAudio } from '../../../shared/logic/mp3.js';
import { parseSayWord } from '../../../shared/logic/voice-word.js';
import { deviceKey, ipKey } from '../guards/gate.js';
import {
  DEFAULT_IP,
  DEVICE_ID,
  TEST_SECRET,
  makeHarness,
  mp3Bytes,
  saysRequest,
  validToken,
  type Harness,
  type HarnessOptions,
  type SaysRequestOptions,
} from '../test-support.js';

const WORKER_URL = 'http://127.0.0.1:8790';

function make(env: Record<string, string | undefined> = {}, options: HarnessOptions = {}): Harness {
  return makeHarness({ VOICE_WORKER_URL: WORKER_URL, ...env }, options);
}

function get(h: Harness, word: string | null, options: SaysRequestOptions = {}): Promise<Response> {
  return Promise.resolve(h.app.fetch(saysRequest(word, options)));
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

async function bodyOf(res: Response): Promise<unknown> {
  return res.json();
}

function writes(h: Harness): number {
  return h.voiceFs.calls.filter((c) => c.op === 'writeFile').length;
}

describe('GET /api/say: happy path', () => {
  it('a miss goes to the worker and is cached; a hit does not', async () => {
    const h = make();
    const bytes = mp3Bytes(40, 9);
    h.worker.reply = () => bytes;

    const first = await get(h, 'ghost');
    expect(first.status).toBe(200);
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(bytes);
    expect(h.worker.calls).toBe(1);
    expect(h.worker.words).toEqual(['ghost']);
    expect(h.voiceFs.files.get('server/data/voice/ghost.mp3')).toEqual(bytes);

    const second = await get(h, 'ghost');
    expect(second.status).toBe(200);
    expect(new Uint8Array(await second.arrayBuffer())).toEqual(bytes);
    expect(h.worker.calls).toBe(1);

    expect(h.requestLogs().map((l) => [l['status'], l['verdict'], l['cache']])).toEqual([
      [200, 'ok', 'miss'],
      [200, 'ok', 'hit'],
    ]);
  });

  it('sends the headers of VOICE-7.4', async () => {
    const h = make();
    const res = await get(h, 'ghost');
    expect(res.headers.get('content-type')).toBe('audio/mpeg');
    expect(res.headers.get('cache-control')).toBe('private, max-age=2592000');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('accepts a 20-letter word', async () => {
    const h = make();
    expect((await get(h, 'a'.repeat(20))).status).toBe(200);
  });

  it('a cache hit works with no worker configured', async () => {
    const h = make({}, { worker: null });
    h.voiceFs.files.set('server/data/voice/ghost.mp3', mp3Bytes());
    expect((await get(h, 'ghost')).status).toBe(200);
  });

  it('a cache hit counts toward the say limits', async () => {
    const h = make({ LIMIT_SAY_DEVICE_PER_MIN: '2' });
    expect((await get(h, 'ghost')).status).toBe(200);
    expect((await get(h, 'ghost')).status).toBe(200);
    const third = await get(h, 'ghost');
    expect(third.status).toBe(429);
    expect(third.headers.get('retry-after')).not.toBeNull();
    expect(h.worker.calls).toBe(1);
  });
});

describe('GET /api/say: error paths', () => {
  it('kill switches answer 503 with the fixed body, before the token', async () => {
    for (const env of [{ AI_DISABLED: '1' }, { VOICE_DISABLED: '1' }]) {
      const h = make(env);
      const res = await get(h, 'ghost', { token: null });
      expect(res.status).toBe(503);
      expect(await bodyOf(res)).toEqual({ error: 'voice_unavailable' });
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(h.worker.calls).toBe(0);
      expect(h.requestLogs()[0]?.['verdict']).toBe('kill_switch');
    }
  });

  it('no token is 401', async () => {
    const h = make();
    const res = await get(h, 'ghost', { token: null });
    expect(res.status).toBe(401);
    expect(await bodyOf(res)).toEqual({ error: 'unauthorized' });
    expect(h.worker.calls).toBe(0);
  });

  it('a bad word is 400 and adds strikes', async () => {
    const h = make();
    const res = await get(h, 'Ghost');
    expect(res.status).toBe(400);
    expect(await bodyOf(res)).toEqual({ error: 'bad_request' });
    expect(h.worker.calls).toBe(0);
    expect(h.strikes.blockRemainingSec(deviceKey(DEVICE_ID), h.clock.now)).toBe(0);
    for (let i = 0; i < 4; i += 1) await get(h, 'Ghost');
    expect(h.strikes.blockRemainingSec(deviceKey(DEVICE_ID), h.clock.now)).toBeGreaterThan(0);
    expect(h.strikes.blockRemainingSec(ipKey(DEFAULT_IP), h.clock.now)).toBe(0);
  });

  it('a device blocked by /api/say strikes is blocked for /api/wordlist keys too', async () => {
    const h = make();
    for (let i = 0; i < 5; i += 1) await get(h, 'Ghost');
    const res = await get(h, 'ghost');
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).not.toBeNull();
    expect(h.worker.calls).toBe(0);
  });

  it('no worker configured: a miss is 503 voice_unavailable', async () => {
    const h = make({}, { worker: null });
    const res = await get(h, 'ghost');
    expect(res.status).toBe(503);
    expect(await bodyOf(res)).toEqual({ error: 'voice_unavailable' });
    expect(h.requestLogs()[0]).toMatchObject({ verdict: 'worker_not_configured', cache: 'miss' });
  });

  it('worker failures are 503 with the fixed body and a fixed provider kind', async () => {
    for (const reason of ['unreachable', 'status', 'timeout'] as const) {
      const h = make();
      h.worker.failWith(reason);
      const res = await get(h, 'ghost');
      expect(res.status).toBe(503);
      expect(await bodyOf(res)).toEqual({ error: 'voice_unavailable' });
      expect(h.requestLogs()[0]).toMatchObject({ verdict: `worker_${reason}`, providerKind: reason });
      expect(writes(h)).toBe(0);
    }
  });

  it('a worker that throws any error is 503, and the text is never kept', async () => {
    const h = make();
    h.worker.reply = () => {
      throw new Error('kokoro exploded at http://127.0.0.1:8790');
    };
    const res = await get(h, 'ghost');
    expect(res.status).toBe(503);
    expect(JSON.stringify(await bodyOf(res))).not.toMatch(/kokoro|127\.0\.0\.1|8790|worker/i);
    expect(h.lines.join('\n')).not.toMatch(/kokoro|exploded|127\.0\.0\.1|8790/i);
  });

  it('a worker that hangs is 503 after 10 s', async () => {
    const h = make();
    h.worker.hang();
    const p = get(h, 'ghost');
    await tick();
    h.vclock.advance(10_000);
    const res = await p;
    expect(res.status).toBe(503);
    expect(h.requestLogs()[0]).toMatchObject({ verdict: 'worker_timeout', providerKind: 'timeout' });
  });

  it('bad audio from the worker is 502 and is not cached', async () => {
    const bad: Uint8Array[] = [
      new TextEncoder().encode('<html>oops</html>'),
      new Uint8Array(0),
      Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3]),
      new Uint8Array(MAX_SAY_BYTES + 1).fill(0xff),
    ];
    for (const bytes of bad) {
      const h = make();
      h.worker.reply = () => bytes;
      const res = await get(h, 'ghost');
      expect(res.status).toBe(502);
      expect(await bodyOf(res)).toEqual({ error: 'unreadable' });
      expect(writes(h)).toBe(0);
      expect(h.requestLogs()[0]?.['verdict']).toBe('bad_audio');
    }
  });

  it('a worker failure of kind bad_audio (oversized body) is 502', async () => {
    const h = make();
    h.worker.failWith('bad_audio');
    expect((await get(h, 'ghost')).status).toBe(502);
  });

  it('the synthesis cap gives 503 for new words and still serves cache hits', async () => {
    const h = make({ VOICE_DAILY_SYNTH_CAP: '1' });
    expect((await get(h, 'ghost')).status).toBe(200);
    const res = await get(h, 'witch');
    expect(res.status).toBe(503);
    expect(h.requestLogs()[1]?.['verdict']).toBe('synth_cap');
    expect((await get(h, 'ghost')).status).toBe(200);
    expect(h.worker.calls).toBe(1);
  });

  it('a full queue is 503 and the worker never runs twice at once', async () => {
    const h = make();
    const release = h.worker.hold();
    const words = ['apple', 'berry', 'cherry', 'dates', 'elder', 'figgy'];
    const pending = words.map((w) => get(h, w));
    await tick();
    const seventh = await get(h, 'grape');
    expect(seventh.status).toBe(503);
    expect(h.requestLogs().at(-1)?.['verdict']).toBe('queue_full');
    release();
    const all = await Promise.all(pending);
    expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(h.worker.maxActive).toBe(1);
    expect(h.worker.calls).toBe(6);
  });

  it('a word that waits more than 10 s in the queue is 503', async () => {
    const h = make();
    const release = h.worker.hold();
    const a = get(h, 'apple');
    const b = get(h, 'berry');
    const c = get(h, 'cherry');
    await tick();
    h.vclock.advance(10_000); // apple's call times out, berry starts, cherry waited 10 s
    expect((await a).status).toBe(503);
    expect((await c).status).toBe(503);
    expect(h.requestLogs().map((l) => l['verdict'])).toEqual(expect.arrayContaining(['queue_timeout']));
    release();
    expect((await b).status).toBe(200);
  });

  it('a full cache still serves and stores nothing', async () => {
    const h = make({ VOICE_CACHE_MAX_FILES: '1' });
    expect((await get(h, 'ghost')).status).toBe(200);
    const res = await get(h, 'witch');
    expect(res.status).toBe(200);
    expect([...h.voiceFs.files.keys()]).toEqual(['server/data/voice/ghost.mp3']);
    // not cached, so a repeat goes to the worker again
    await get(h, 'witch');
    expect(h.worker.words).toEqual(['ghost', 'witch', 'witch']);
  });

  it('a failing cache write still serves', async () => {
    const h = make();
    h.voiceFs.failWrite = true;
    const res = await get(h, 'ghost');
    expect(res.status).toBe(200);
    expect(checkSayAudio(new Uint8Array(await res.arrayBuffer()))).toBe(true);
    expect(h.voiceFs.files.size).toBe(0);
  });

  it('a cache read that throws is 502 internal_error with a fixed body', async () => {
    const h = make();
    h.voiceFs.read = () => Promise.reject(new Error('secret path /srv/x'));
    const res = await get(h, 'ghost');
    // the cache treats a read error as a miss, so the worker answers
    expect(res.status).toBe(200);
    h.voice.cache.get = () => Promise.reject(new Error('boom /srv/x'));
    const res2 = await get(h, 'witch');
    expect(res2.status).toBe(502);
    expect(await bodyOf(res2)).toEqual({ error: 'unreadable' });
    expect(h.lines.join('\n')).not.toContain('/srv/x');
  });

  it('joined requests both get the bytes and only one write happens', async () => {
    const h = make();
    const release = h.worker.hold();
    const a = get(h, 'ghost');
    await tick();
    const b = get(h, 'ghost');
    await tick();
    release();
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra.status).toBe(200);
    expect(rb.status).toBe(200);
    expect(new Uint8Array(await ra.arrayBuffer())).toEqual(new Uint8Array(await rb.arrayBuffer()));
    expect(h.worker.calls).toBe(1);
    expect(writes(h)).toBe(1);
  });

  it('methods other than GET are not served and never reach the worker', async () => {
    const h = make();
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
      const res = await get(h, 'ghost', { method, body: 'word=ghost' });
      expect(res.status).toBe(404);
    }
    expect(h.worker.calls).toBe(0);
    expect(h.requestLogs().every((l) => l['verdict'] === 'bad_method')).toBe(true);
  });
});

describe('GET /api/say — P2: a rejected word never reaches the worker or the disk', () => {
  const enc = (s: string): string => {
    try {
      return encodeURIComponent(s);
    } catch {
      return 'x';
    }
  };

  it('holds for generated queries', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.string().map((s) => `word=${enc(s)}`),
          fc.tuple(fc.string(), fc.string()).map(([a, b]) => `word=${enc(a)}&word=${enc(b)}`),
          fc.tuple(fc.string(), fc.string()).map(([k, v]) => `${enc(k)}=${enc(v)}`),
          fc.tuple(fc.string(), fc.string()).map(([v, x]) => `word=${enc(v)}&${enc(x)}=1`),
          fc.constantFrom('', 'word', 'word=', '?', 'word=%00', 'word=..%2f..%2fetc', 'word=%2e%2e'),
        ),
        async (query) => {
          const params = new URLSearchParams(query);
          const entries = [...params.entries()];
          const single = entries.length === 1 && entries[0]?.[0] === 'word';
          fc.pre(!(single && parseSayWord(entries[0]?.[1]).ok));
          const h = make();
          const res = await get(h, null, { query });
          expect(res.status).toBe(400);
          expect(await bodyOf(res)).toEqual({ error: 'bad_request' });
          expect(h.worker.calls).toBe(0);
          expect(h.voiceFs.mutations).toHaveLength(0);
          expect(h.requestLogs()).toHaveLength(1);
          const raw = entries[0]?.[1] ?? '';
          if (raw.length >= 6) expect(h.lines.join('\n')).not.toContain(raw);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('no token gives 401 and the same guarantees', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string(), async (s) => {
        const h = make();
        const res = await get(h, null, { query: `word=${enc(s)}`, token: null });
        expect(res.status).toBe(401);
        expect(h.worker.calls).toBe(0);
        expect(h.voiceFs.mutations).toHaveLength(0);
        expect(h.requestLogs()).toHaveLength(1);
      }),
      { numRuns: 50 },
    );
  });
});

describe('GET /api/say — P7: audio that fails the check is never sent or cached', () => {
  it('holds for random worker output', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 400 }), async (bytes) => {
        fc.pre(!checkSayAudio(bytes));
        const h = make();
        h.worker.reply = () => bytes;
        const res = await get(h, 'ghost');
        expect(res.status).toBe(502);
        expect(writes(h)).toBe(0);
        expect(h.voiceFs.files.size).toBe(0);
      }),
    );
  });

  it('good audio is sent unchanged', async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 400 }), async (tail) => {
        const bytes = Uint8Array.from([0xff, 0xfb, ...tail]);
        const h = make();
        h.worker.reply = () => bytes;
        const res = await get(h, 'ghost');
        expect(res.status).toBe(200);
        expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
      }),
      { numRuns: 50 },
    );
  });

  it('a bad cached file is removed and the worker is used', async () => {
    const h = make();
    h.voiceFs.files.set('server/data/voice/ghost.mp3', new TextEncoder().encode('<html>'));
    const res = await get(h, 'ghost');
    expect(res.status).toBe(200);
    expect(h.worker.calls).toBe(1);
    expect(checkSayAudio(h.voiceFs.files.get('server/data/voice/ghost.mp3') ?? new Uint8Array(0))).toBe(true);
  });
});

describe('GET /api/say — P9: the logs hide the word', () => {
  const FIXED =
    'route status verdict deviceHash ipHash inTok outTok costUsd latencyMs stopReason providerKind cache hit miss none ' +
    'ok unauthorized rate_limited bad_word kill_switch queue_full synth_cap worker_status bad_audio internal_error ' +
    'end_turn level event error info listening blocked_ip blocked_device ip_limit device_limit no_token bad_token';

  const scenarios = ['hit', 'miss', '400', '401', '429', '502', '503'] as const;

  it('holds for every outcome', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z]{6,14}$/),
        fc.constantFrom(...scenarios),
        async (word, scenario) => {
          fc.pre(parseSayWord(word).ok && !FIXED.includes(word) && !WORKER_URL.includes(word));
          const h = make(scenario === '429' ? { LIMIT_SAY_DEVICE_PER_MIN: '1' } : {});
          switch (scenario) {
            case 'hit':
              await get(h, word);
              await get(h, word);
              break;
            case 'miss':
              await get(h, word);
              break;
            case '400':
              await get(h, null, { query: `word=${word}1` });
              break;
            case '401':
              await get(h, word, { token: null });
              break;
            case '429':
              await get(h, word);
              await get(h, word);
              break;
            case '502':
              h.worker.reply = () => new TextEncoder().encode('<html>');
              await get(h, word);
              break;
            case '503':
              h.worker.failWith('status');
              await get(h, word);
              break;
          }
          const all = h.lines.join('\n');
          expect(h.requestLogs().length).toBeGreaterThan(0);
          for (const secret of [word, `word=${word}`, validToken(), TEST_SECRET, WORKER_URL, DEFAULT_IP]) {
            expect(all).not.toContain(secret);
          }
        },
      ),
      { numRuns: 60 },
    );
  });
});
