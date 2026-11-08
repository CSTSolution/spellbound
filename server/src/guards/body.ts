/**
 * Request body handling for POST /api/wordlist.
 *
 *  - `readCapped` reads a stream and stops as soon as the cap is passed, so
 *    memory never exceeds the cap plus one chunk.
 *  - `parseImage` accepts exactly one image, either as `multipart/form-data`
 *    (one file part named `image`, nothing else) or as `application/json`
 *    (exactly one key `image` holding base64).
 *
 * Refs: SNAP-9.6, SNAP-9.7; design section 3.6.
 */

/** Largest accepted image: 2 MB. */
export const IMAGE_MAX_BYTES = 2_097_152;
/** Multipart cap: the image plus 16 KiB of framing. */
export const MULTIPART_CAP = IMAGE_MAX_BYTES + 16_384;
/** JSON cap: the image as base64 plus 1 KiB. */
export const JSON_CAP = Math.ceil((IMAGE_MAX_BYTES * 4) / 3) + 1024;

export type ReadResult = { tooLarge: false; bytes: Uint8Array } | { tooLarge: true };

/**
 * Read a stream into one array. As soon as the running total passes `cap`,
 * cancel the stream and report `tooLarge`. A `null` body is an empty body.
 * Errors from the stream are not caught here.
 */
export async function readCapped(stream: ReadableStream<Uint8Array> | null, cap: number): Promise<ReadResult> {
  if (stream === null) return { tooLarge: false, bytes: new Uint8Array(0) };
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > cap) {
        await reader.cancel().catch(() => undefined);
        return { tooLarge: true };
      }
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return { tooLarge: false, bytes };
}

/** Body cap for a content type, or null if the type is not accepted. */
export function capForContentType(contentType: string | null): number | null {
  const type = (contentType ?? '').toLowerCase();
  if (type.startsWith('multipart/form-data')) return MULTIPART_CAP;
  if (type.startsWith('application/json')) return JSON_CAP;
  return null;
}

export type ParseResult =
  | { ok: true; bytes: Uint8Array; declaredMime?: string }
  | { ok: false; reason: 'bad_request' | 'too_large' };

const BAD: ParseResult = { ok: false, reason: 'bad_request' };
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

/** Decoded size of a padded base64 string of valid length. */
function decodedLength(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return (base64.length / 4) * 3 - padding;
}

export async function parseImage(contentType: string | null, bytes: Uint8Array): Promise<ParseResult> {
  const type = (contentType ?? '').toLowerCase();
  try {
    if (type.startsWith('multipart/form-data') && contentType !== null) {
      return await parseMultipart(contentType, bytes);
    }
    if (type.startsWith('application/json')) return parseJson(bytes);
  } catch {
    return BAD;
  }
  return BAD;
}

async function parseMultipart(contentType: string, bytes: Uint8Array): Promise<ParseResult> {
  const form = await new Response(bytes, { headers: { 'content-type': contentType } }).formData();
  const entries = Array.from(form.entries());
  if (entries.length !== 1) return BAD;
  const entry = entries[0];
  if (entry === undefined) return BAD;
  const [name, value] = entry;
  if (name !== 'image' || typeof value === 'string') return BAD;
  const image = new Uint8Array(await value.arrayBuffer());
  return value.type === '' ? { ok: true, bytes: image } : { ok: true, bytes: image, declaredMime: value.type };
}

function parseJson(bytes: Uint8Array): ParseResult {
  const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return BAD;
  const keys = Object.keys(parsed);
  if (keys.length !== 1 || keys[0] !== 'image') return BAD;
  const base64 = (parsed as Record<string, unknown>)['image'];
  if (typeof base64 !== 'string' || base64.length === 0) return BAD;
  if (base64.length % 4 !== 0 || !BASE64_RE.test(base64)) return BAD;
  if (decodedLength(base64) > IMAGE_MAX_BYTES) return { ok: false, reason: 'too_large' };
  return { ok: true, bytes: new Uint8Array(Buffer.from(base64, 'base64')) };
}
