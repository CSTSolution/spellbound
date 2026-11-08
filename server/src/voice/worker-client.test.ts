import { describe, expect, it, vi } from 'vitest';
import { MAX_SAY_BYTES } from '../../../shared/logic/mp3.js';
import { WorkerFailure } from './scheduler.js';
import { createWorkerRun } from './worker-client.js';

const BASE = 'http://127.0.0.1:8790';
const audio = Uint8Array.from([0xff, 0xfb, 1, 2, 3]);

async function failureOf(p: Promise<unknown>): Promise<WorkerFailure> {
  try {
    await p;
  } catch (e) {
    if (e instanceof WorkerFailure) return e;
    throw e;
  }
  throw new Error('did not fail');
}

describe('createWorkerRun', () => {
  it('returns null for an empty or non-loopback URL', () => {
    const f = vi.fn();
    for (const url of ['', 'http://evil.example', 'https://127.0.0.1:8790', 'file:///x']) {
      expect(createWorkerRun({ baseUrl: url, fetch: f as unknown as typeof fetch })).toBeNull();
    }
    expect(f).not.toHaveBeenCalled();
  });

  it('calls /synth with the encoded word, no redirects, and the signal', async () => {
    const f = vi.fn(async () => new Response(audio, { status: 200 }));
    const run = createWorkerRun({ baseUrl: BASE, fetch: f as unknown as typeof fetch });
    const ctrl = new AbortController();
    const bytes = await run?.('ghost', ctrl.signal);
    expect(bytes).toEqual(audio);
    const call = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe('http://127.0.0.1:8790/synth?word=ghost');
    expect(call[1].redirect).toBe('error');
    expect(call[1].signal).toBe(ctrl.signal);
  });

  it('a non-200 is status', async () => {
    const f = vi.fn(async () => new Response('{"error":"busy"}', { status: 503 }));
    const run = createWorkerRun({ baseUrl: BASE, fetch: f as unknown as typeof fetch });
    expect((await failureOf(run?.('cat', new AbortController().signal) as Promise<unknown>)).reason).toBe('status');
  });

  it('a throw is unreachable, and its message is not kept', async () => {
    const f = vi.fn(async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:8790');
    });
    const run = createWorkerRun({ baseUrl: BASE, fetch: f as unknown as typeof fetch });
    const failure = await failureOf(run?.('cat', new AbortController().signal) as Promise<unknown>);
    expect(failure.reason).toBe('unreachable');
    expect(failure.message).toBe('unreachable');
    expect(JSON.stringify(failure)).not.toContain('127.0.0.1');
  });

  it('an abort is timeout', async () => {
    const ctrl = new AbortController();
    const f = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted http://127.0.0.1:8790')));
        }),
    );
    const run = createWorkerRun({ baseUrl: BASE, fetch: f as unknown as typeof fetch });
    const p = failureOf(run?.('cat', ctrl.signal) as Promise<unknown>);
    ctrl.abort();
    const failure = await p;
    expect(failure.reason).toBe('timeout');
    expect(failure.message).not.toContain('127.0.0.1');
  });

  it('a body over 200 KB is bad_audio; exactly 200 KB is accepted', async () => {
    const big = new Uint8Array(MAX_SAY_BYTES + 1).fill(1);
    const run = createWorkerRun({
      baseUrl: BASE,
      fetch: (async () => new Response(big, { status: 200 })) as typeof fetch,
    });
    expect((await failureOf(run?.('cat', new AbortController().signal) as Promise<unknown>)).reason).toBe('bad_audio');

    const exact = new Uint8Array(MAX_SAY_BYTES).fill(1);
    const run2 = createWorkerRun({
      baseUrl: BASE,
      fetch: (async () => new Response(exact, { status: 200 })) as typeof fetch,
    });
    expect((await run2?.('cat', new AbortController().signal))?.length).toBe(MAX_SAY_BYTES);
  });
});
