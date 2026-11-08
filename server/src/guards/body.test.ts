/**
 * Tests for body.ts. Properties: P-SIZE-2 (readCapped), P-ONE-1 (parser level).
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  IMAGE_MAX_BYTES,
  JSON_CAP,
  MULTIPART_CAP,
  capForContentType,
  parseImage,
  readCapped,
} from './body.js';

const PNG_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);

/** A pull-based stream that counts how many bytes were actually pulled. */
function countingStream(chunks: Uint8Array[]): { stream: ReadableStream<Uint8Array>; pulled: () => number } {
  let index = 0;
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        const chunk = chunks[index];
        index += 1;
        if (chunk === undefined) {
          controller.close();
          return;
        }
        pulled += chunk.length;
        controller.enqueue(chunk);
      },
    },
    { highWaterMark: 0 },
  );
  return { stream, pulled: () => pulled };
}

async function encodeForm(form: FormData): Promise<{ contentType: string; bytes: Uint8Array }> {
  const response = new Response(form);
  const contentType = response.headers.get('content-type') ?? '';
  return { contentType, bytes: new Uint8Array(await response.arrayBuffer()) };
}

function pngFile(name = 'photo.png', type = 'image/png'): File {
  return new File([PNG_BYTES], name, { type });
}

function jsonBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

describe('readCapped — P-SIZE-2', () => {
  const chunksArb = fc.array(fc.uint8Array({ maxLength: 50 }), { maxLength: 20 });

  it('never pulls more than cap + the largest chunk, and reports tooLarge iff total > cap', async () => {
    await fc.assert(
      fc.asyncProperty(chunksArb, fc.integer({ min: 0, max: 300 }), async (chunks, cap) => {
        const total = chunks.reduce((sum, c) => sum + c.length, 0);
        const largest = chunks.reduce((m, c) => Math.max(m, c.length), 0);
        const { stream, pulled } = countingStream(chunks);
        const result = await readCapped(stream, cap);

        expect(result.tooLarge).toBe(total > cap);
        expect(pulled()).toBeLessThanOrEqual(cap + largest);
        if (!result.tooLarge) {
          expect(result.bytes.length).toBe(total);
          expect(Array.from(result.bytes)).toEqual(chunks.flatMap((c) => Array.from(c)));
        }
      }),
    );
  });

  it('treats a null body as empty', async () => {
    const result = await readCapped(null, 10);
    expect(result).toEqual({ tooLarge: false, bytes: new Uint8Array(0) });
  });

  it('accepts a body of exactly the cap and rejects cap + 1', async () => {
    const exact = await readCapped(countingStream([new Uint8Array(10)]).stream, 10);
    expect(exact.tooLarge).toBe(false);
    const over = await readCapped(countingStream([new Uint8Array(11)]).stream, 10);
    expect(over.tooLarge).toBe(true);
  });
});

describe('capForContentType', () => {
  it('maps the two accepted types and rejects the rest', () => {
    expect(capForContentType('multipart/form-data; boundary=x')).toBe(MULTIPART_CAP);
    expect(capForContentType('Application/JSON; charset=utf-8')).toBe(JSON_CAP);
    expect(capForContentType('text/plain')).toBeNull();
    expect(capForContentType('image/png')).toBeNull();
    expect(capForContentType(null)).toBeNull();
  });

  it('has the documented sizes', () => {
    expect(MULTIPART_CAP).toBe(2_097_152 + 16_384);
    expect(JSON_CAP).toBe(Math.ceil((2_097_152 * 4) / 3) + 1024);
  });
});

describe('parseImage — multipart', () => {
  it('accepts exactly one file part named image', async () => {
    const form = new FormData();
    form.append('image', pngFile());
    const { contentType, bytes } = await encodeForm(form);
    const result = await parseImage(contentType, bytes);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Array.from(result.bytes)).toEqual(Array.from(PNG_BYTES));
      expect(result.declaredMime).toBe('image/png');
    }
  });

  it('P-ONE-1: rejects 0 files, 2 or more files, any extra field, and another name', async () => {
    const cases: Array<(form: FormData) => void> = [
      () => undefined,
      (f) => {
        f.append('image', pngFile());
        f.append('image', pngFile('two.png'));
      },
      (f) => {
        f.append('image', pngFile());
        f.append('note', 'hello');
      },
      (f) => {
        f.append('image', pngFile());
        f.append('other', pngFile('b.png'));
      },
      (f) => f.append('photo', pngFile()),
      (f) => f.append('image', 'just text, not a file'),
    ];
    for (const build of cases) {
      const form = new FormData();
      build(form);
      const { contentType, bytes } = await encodeForm(form);
      expect(await parseImage(contentType, bytes)).toEqual({ ok: false, reason: 'bad_request' });
    }
  });

  it('P-ONE-1: any count other than one file is rejected', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: 4 }),
        fc.integer({ min: 0, max: 3 }),
        async (files, fields) => {
          fc.pre(files !== 1 || fields !== 0);
          const form = new FormData();
          for (let i = 0; i < files; i++) form.append('image', pngFile(`f${i}.png`));
          for (let i = 0; i < fields; i++) form.append(`extra${i}`, 'x');
          const { contentType, bytes } = await encodeForm(form);
          const result = await parseImage(contentType, bytes);
          expect(result.ok).toBe(false);
        },
      ),
      { numRuns: 40 },
    );
  });

  it('rejects broken multipart bytes and a missing boundary', async () => {
    expect((await parseImage('multipart/form-data; boundary=zzz', new TextEncoder().encode('garbage'))).ok).toBe(false);
    expect((await parseImage('multipart/form-data', new TextEncoder().encode('garbage'))).ok).toBe(false);
  });

  it('passes the bytes through when the part has no type', async () => {
    const form = new FormData();
    form.append('image', new File([PNG_BYTES], 'x.bin', { type: '' }));
    const { contentType, bytes } = await encodeForm(form);
    const result = await parseImage(contentType, bytes);
    // Some runtimes label an untyped part "text/plain"; either way the bytes come through.
    expect(result.ok).toBe(true);
    if (result.ok) expect(Array.from(result.bytes)).toEqual(Array.from(PNG_BYTES));
  });
});

describe('parseImage — JSON', () => {
  const b64 = Buffer.from(PNG_BYTES).toString('base64');

  it('accepts exactly one key image holding base64', async () => {
    const result = await parseImage('application/json', jsonBytes({ image: b64 }));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(Array.from(result.bytes)).toEqual(Array.from(PNG_BYTES));
      expect(result.declaredMime).toBeUndefined();
    }
  });

  it('accepts a charset parameter on the content type', async () => {
    expect((await parseImage('application/json; charset=utf-8', jsonBytes({ image: b64 }))).ok).toBe(true);
  });

  it('rejects bad base64', async () => {
    for (const bad of ['!!!!', 'abc', 'ab=c', '====', 'a b c d', '']) {
      expect(await parseImage('application/json', jsonBytes({ image: bad }))).toEqual({ ok: false, reason: 'bad_request' });
    }
  });

  it('P-ONE-1: rejects extra keys, no keys, a wrong key and non-string values', async () => {
    const bodies: unknown[] = [
      { image: b64, extra: 1 },
      { image: b64, mime: 'image/png' },
      {},
      { photo: b64 },
      { image: 12 },
      { image: null },
      { image: [b64] },
      [b64],
      b64,
      null,
    ];
    for (const body of bodies) {
      expect(await parseImage('application/json', jsonBytes(body))).toEqual({ ok: false, reason: 'bad_request' });
    }
  });

  it('rejects invalid JSON and invalid UTF-8', async () => {
    expect((await parseImage('application/json', new TextEncoder().encode('{not json'))).ok).toBe(false);
    expect((await parseImage('application/json', Uint8Array.from([0x7b, 0xff, 0xfe, 0x7d]))).ok).toBe(false);
  });

  it('reports too_large when the decoded image is over 2 MB, and accepts exactly 2 MB', async () => {
    const exact = Buffer.alloc(IMAGE_MAX_BYTES).toString('base64');
    const over = Buffer.alloc(IMAGE_MAX_BYTES + 1).toString('base64');
    expect((await parseImage('application/json', jsonBytes({ image: exact }))).ok).toBe(true);
    expect(await parseImage('application/json', jsonBytes({ image: over }))).toEqual({ ok: false, reason: 'too_large' });
  });
});

describe('parseImage — other types', () => {
  it('rejects other content types and a missing one', async () => {
    expect((await parseImage('image/png', PNG_BYTES)).ok).toBe(false);
    expect((await parseImage('text/plain', PNG_BYTES)).ok).toBe(false);
    expect((await parseImage(null, PNG_BYTES)).ok).toBe(false);
  });
});
