/**
 * api-client.ts — the only code that calls /api/device, /api/wordlist and /api/say.
 *
 * - `getToken()` reads the device token from storage first, then calls
 *   `POST /api/device` once. The token is kept in memory too, so the app
 *   still works when storage is blocked (SNAP-3.2).
 * - `uploadList(blob, signal)` sends exactly one multipart part named
 *   `image` with a Bearer token, retrying once after a 401 with a fresh
 *   token (SNAP-3.4, SNAP-4.1). `/api/wordlist` is called only from the
 *   Snap a list flow and only with an image.
 * - `fetchSay(word, signal)` asks `/api/say` for the voice of one custom
 *   word (only a say word; anything else makes no request). It accepts the
 *   answer only if it is 200, `audio/mpeg`, at most 200 KB and passes the
 *   MP3 check; the audio engine uses it, with a 401 retry like `uploadList`
 *   (VOICE-9.1, VOICE-9.9).
 * - Results are typed and built from the HTTP status only. Server body text
 *   is never copied into a result (SNAP-4.3, SNAP-7.2). Words are cleaned
 *   again with `finaliseWords`, because the client does not trust the
 *   server either.
 *
 * The token is sent only to /api/wordlist and /api/say and never shown
 * (SNAP-3.3). `uploadList` has a 45 s deadline from its start (token request
 * included); passing it gives the `timeout` status, distinct from the
 * parent's Cancel (`aborted`). The downscale step happens before this and is
 * not counted. The 6 s limit of `fetchSay` is kept by the caller
 * (`word-voice.ts`), which aborts the signal.
 *
 * Refs: SNAP-3.1 to SNAP-3.4, SNAP-4.1, SNAP-4.3, SNAP-4.5, SNAP-7.2;
 *       VOICE-9.1, VOICE-9.9, VOICE-10.4; design 4.3, 4.4, voice 9.1.
 */

import { checkSayAudio, MAX_SAY_BYTES } from '../../../shared/logic/mp3.js';
import { parseSayWord } from '../../../shared/logic/voice-word.js';
import { finaliseWords } from '../../../shared/logic/word-list.js';
import type { SafeStorage } from './safe-storage.js';
import { defaultClock, type Clock } from './clock.js';

export const TOKEN_KEY = 'spellbound-device-token';
/** Client deadline for one upload, token request included. The server's own provider timeout is 30 s. */
export const UPLOAD_DEADLINE_MS = 45_000;
const TOKEN_RE = /^sb1\.[A-Za-z0-9_-]+\.\d+\.[A-Za-z0-9_-]+$/;
const TOKEN_MAX = 200;
const RETRY_AFTER_MAX = 86_400;

export type UploadErrorStatus =
  | 'bad_photo' // 400, 413, 415
  | 'unauthorized' // 401 after one retry
  | 'rate_limited' // 429
  | 'unreadable' // 502, or a 200 we cannot read
  | 'unavailable' // 503
  | 'network' // fetch threw
  | 'aborted' // the parent pressed Cancel
  | 'timeout' // the 45 s client deadline passed
  | 'server'; // any other status

export type UploadResult =
  | { kind: 'words'; words: string[] }
  | { kind: 'error'; status: UploadErrorStatus; retryAfterSec?: number };

export type TokenResult = { ok: true; token: string } | { ok: false; status: UploadErrorStatus; retryAfterSec?: number };

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export type ApiClientDeps = {
  fetch: FetchLike;
  storage: SafeStorage;
  /** Default `/api` (Vite proxies it in dev). */
  base?: string;
  /** Timers for the upload deadline. Default: the global timers. */
  clock?: Clock;
  /** Deadline for `uploadList` in ms. Default `UPLOAD_DEADLINE_MS`. */
  deadlineMs?: number;
};

export type ApiClient = {
  getToken(signal?: AbortSignal): Promise<TokenResult>;
  uploadList(image: Blob, signal?: AbortSignal): Promise<UploadResult>;
  /** Voice of one custom word from `/api/say`. Never throws. */
  fetchSay(word: string, signal?: AbortSignal): Promise<SayResult>;
};

export type SayResult =
  | { kind: 'audio'; bytes: ArrayBuffer }
  | { kind: 'error'; status: UploadErrorStatus; retryAfterSec?: number };

/** Read at most `limit` bytes of a response body; `null` if it is longer. */
async function readBodyLimited(res: Response, limit: number): Promise<Uint8Array | null> {
  const declared = res.headers.get('Content-Length');
  if (declared !== null && /^\d{1,15}$/.test(declared) && Number(declared) > limit) return null;
  const body = res.body;
  if (body === null) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function isValidToken(v: unknown): v is string {
  return typeof v === 'string' && v.length <= TOKEN_MAX && TOKEN_RE.test(v);
}

/** Integer seconds 1..86400 from `Retry-After`; anything else is ignored. */
export function parseRetryAfter(value: string | null): number | undefined {
  if (value === null) return undefined;
  const t = value.trim();
  if (!/^[0-9]{1,6}$/.test(t)) return undefined;
  const n = Number.parseInt(t, 10);
  return n >= 1 && n <= RETRY_AFTER_MAX ? n : undefined;
}

/** Map a non-200 HTTP status to a fixed client status. */
export function statusFromHttp(status: number): UploadErrorStatus {
  switch (status) {
    case 400:
    case 413:
    case 415:
      return 'bad_photo';
    case 401:
      return 'unauthorized';
    case 429:
      return 'rate_limited';
    case 502:
      return 'unreadable';
    case 503:
      return 'unavailable';
    default:
      return 'server';
  }
}

function errorFrom(res: Response): { kind: 'error'; status: UploadErrorStatus; retryAfterSec?: number } {
  const status = statusFromHttp(res.status);
  if (status === 'rate_limited') {
    const retry = parseRetryAfter(res.headers.get('Retry-After'));
    if (retry !== undefined) return { kind: 'error', status, retryAfterSec: retry };
  }
  return { kind: 'error', status };
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return (await res.json()) as unknown;
  } catch {
    return undefined;
  }
}

/** Re-reads `signal.aborted` at call time, so TypeScript does not keep a stale narrowing across an await. */
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function isAbort(signal: AbortSignal | undefined, error: unknown): boolean {
  return signal?.aborted === true || (error instanceof DOMException && error.name === 'AbortError');
}

export function createApiClient(deps: ApiClientDeps): ApiClient {
  const base = deps.base ?? '/api';
  const clock = deps.clock ?? defaultClock;
  const deadlineMs = deps.deadlineMs ?? UPLOAD_DEADLINE_MS;
  let memoryToken: string | null = null;

  function forgetToken(): void {
    memoryToken = null;
    deps.storage.remove(TOKEN_KEY);
  }

  async function getToken(signal?: AbortSignal): Promise<TokenResult> {
    if (memoryToken !== null) return { ok: true, token: memoryToken };
    const stored = deps.storage.read(TOKEN_KEY);
    if (isValidToken(stored)) {
      memoryToken = stored;
      return { ok: true, token: stored };
    }

    let res: Response;
    try {
      res = await deps.fetch(`${base}/device`, {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        ...(signal !== undefined ? { signal } : {}),
      });
    } catch (error) {
      return { ok: false, status: isAbort(signal, error) ? 'aborted' : 'network' };
    }
    if (res.status !== 200) {
      const e = errorFrom(res);
      // A 401 from /api/device is not a token problem: report it as a server fault.
      const status = e.status === 'unauthorized' ? 'server' : e.status;
      return e.retryAfterSec !== undefined ? { ok: false, status, retryAfterSec: e.retryAfterSec } : { ok: false, status };
    }
    const body = await readJson(res);
    const token = typeof body === 'object' && body !== null ? (body as Record<string, unknown>)['token'] : undefined;
    if (!isValidToken(token)) return { ok: false, status: 'server' };
    memoryToken = token;
    deps.storage.write(TOKEN_KEY, token); // false = memory only; that is fine
    return { ok: true, token };
  }

  async function sendOnce(
    image: Blob,
    token: string,
    signal?: AbortSignal,
  ): Promise<{ kind: 'response'; res: Response } | { kind: 'error'; status: UploadErrorStatus }> {
    const form = new FormData();
    form.append('image', image, 'photo.jpg');
    try {
      const res = await deps.fetch(`${base}/wordlist`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
        credentials: 'omit',
        cache: 'no-store',
        ...(signal !== undefined ? { signal } : {}),
      });
      return { kind: 'response', res };
    } catch (error) {
      return { kind: 'error', status: isAbort(signal, error) ? 'aborted' : 'network' };
    }
  }

  /** The upload steps (token, send, one 401 retry). `signal` aborts every step. */
  async function uploadSteps(image: Blob, signal: AbortSignal): Promise<UploadResult> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (signal?.aborted === true) return { kind: 'error', status: 'aborted' };
      const t = await getToken(signal);
      if (!t.ok) {
        return t.retryAfterSec !== undefined
          ? { kind: 'error', status: t.status, retryAfterSec: t.retryAfterSec }
          : { kind: 'error', status: t.status };
      }

      const sent = await sendOnce(image, t.token, signal);
      if (sent.kind === 'error') return sent;
      const res = sent.res;

      if (res.status === 401) {
        forgetToken();
        continue; // one fresh token, one retry (SNAP-3.4)
      }
      if (res.status !== 200) return errorFrom(res);

      const body = await readJson(res);
      if (isAborted(signal)) return { kind: 'error', status: 'aborted' };
      const words = typeof body === 'object' && body !== null ? (body as Record<string, unknown>)['words'] : undefined;
      if (!Array.isArray(words)) return { kind: 'error', status: 'unreadable' };
      const strings = words.filter((w): w is string => typeof w === 'string');
      return { kind: 'words', words: finaliseWords(strings) };
    }
    return { kind: 'error', status: 'unauthorized' };
  }

  /**
   * Upload with a deadline that starts now and covers the token request.
   * The parent's signal and the deadline are joined with a plain
   * AbortController (no AbortSignal.any / AbortSignal.timeout). Timer and
   * listener are always removed before returning.
   */
  async function uploadList(image: Blob, signal?: AbortSignal): Promise<UploadResult> {
    if (signal?.aborted === true) return { kind: 'error', status: 'aborted' };

    const ctrl = new AbortController();
    const state = { timedOut: false };
    const onParentAbort = (): void => ctrl.abort();
    signal?.addEventListener('abort', onParentAbort, { once: true });
    const timer = clock.setTimeout(() => {
      state.timedOut = true;
      ctrl.abort();
    }, deadlineMs);

    try {
      const result = await uploadSteps(image, ctrl.signal);
      // Our own abort, not the parent's Cancel, means the deadline passed.
      if (result.kind === 'error' && result.status === 'aborted' && state.timedOut && !isAborted(signal)) {
        return { kind: 'error', status: 'timeout' };
      }
      return result;
    } finally {
      clock.clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

  /**
   * The voice of one custom word. A word that is not a say word makes no
   * request. One retry after a 401 with a fresh token. The result is built
   * from the status only; server text is never copied (VOICE-9.9).
   */
  async function fetchSay(word: string, signal?: AbortSignal): Promise<SayResult> {
    if (!parseSayWord(word).ok) return { kind: 'error', status: 'server' };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (isAborted(signal)) return { kind: 'error', status: 'aborted' };
      const t = await getToken(signal);
      if (!t.ok) {
        return t.retryAfterSec !== undefined
          ? { kind: 'error', status: t.status, retryAfterSec: t.retryAfterSec }
          : { kind: 'error', status: t.status };
      }

      let res: Response;
      try {
        res = await deps.fetch(`${base}/say?word=${encodeURIComponent(word)}`, {
          method: 'GET',
          headers: { Authorization: `Bearer ${t.token}` },
          credentials: 'omit',
          cache: 'default',
          ...(signal !== undefined ? { signal } : {}),
        });
      } catch (error) {
        return { kind: 'error', status: isAbort(signal, error) ? 'aborted' : 'network' };
      }

      if (res.status === 401) {
        forgetToken();
        continue;
      }
      if (res.status !== 200) return errorFrom(res);
      if (!(res.headers.get('Content-Type') ?? '').toLowerCase().startsWith('audio/mpeg')) {
        return { kind: 'error', status: 'unreadable' };
      }
      let bytes: Uint8Array | null;
      try {
        bytes = await readBodyLimited(res, MAX_SAY_BYTES);
      } catch (error) {
        return { kind: 'error', status: isAbort(signal, error) ? 'aborted' : 'network' };
      }
      if (isAborted(signal)) return { kind: 'error', status: 'aborted' };
      if (bytes === null || !checkSayAudio(bytes)) return { kind: 'error', status: 'unreadable' };
      const copy = new ArrayBuffer(bytes.length);
      new Uint8Array(copy).set(bytes);
      return { kind: 'audio', bytes: copy };
    }
    return { kind: 'error', status: 'unauthorized' };
  }

  return { getToken, uploadList, fetchSay };
}
