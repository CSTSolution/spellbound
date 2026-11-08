/**
 * Tests for image-downscale.ts with a fake decoder and encoder (no real canvas).
 */

import { describe, expect, it } from 'vitest';
import { MAX_UPLOAD_BYTES, downscaleToJpeg, type CanvasLike, type DecodedImage, type DownscaleDeps } from './image-downscale.js';

type Rec = { qualities: number[]; drawn: Array<[number, number]>; closed: number; canvas: { width: number; height: number } };

function deps(opts: {
  width?: number;
  height?: number;
  sizeFor?: (q: number) => number | null;
  decodeFails?: boolean;
  noContext?: boolean;
}): { deps: DownscaleDeps; rec: Rec } {
  const rec: Rec = { qualities: [], drawn: [], closed: 0, canvas: { width: 0, height: 0 } };
  const image: DecodedImage = {
    width: opts.width ?? 4000,
    height: opts.height ?? 3000,
    close: () => {
      rec.closed += 1;
    },
  };
  const canvas: CanvasLike = {
    get width() {
      return rec.canvas.width;
    },
    set width(v: number) {
      rec.canvas.width = v;
    },
    get height() {
      return rec.canvas.height;
    },
    set height(v: number) {
      rec.canvas.height = v;
    },
    getContext: () =>
      opts.noContext === true
        ? null
        : {
            drawImage: (_img, _x, _y, w, h) => {
              rec.drawn.push([w, h]);
            },
          },
    toBlob: (cb, type, q) => {
      rec.qualities.push(q);
      expect(type).toBe('image/jpeg');
      const size = (opts.sizeFor ?? (() => 500_000))(q);
      cb(size === null ? null : new Blob([new Uint8Array(size)], { type: 'image/jpeg' }));
    },
  };
  return {
    rec,
    deps: {
      decode: async () => {
        if (opts.decodeFails === true) throw new Error('bad file');
        return image;
      },
      createCanvas: () => canvas,
    },
  };
}

const original = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3])], { type: 'image/jpeg' });

describe('downscaleToJpeg', () => {
  it('scales 4000×3000 to 1600×1200 and stops at 0.8 when small enough', async () => {
    const { deps: d, rec } = deps({});
    const r = await downscaleToJpeg(original, d);
    expect(r).toMatchObject({ kind: 'ok', width: 1600, height: 1200, quality: 0.8 });
    expect(rec.drawn).toEqual([[1600, 1200]]);
    expect(rec.qualities).toEqual([0.8]);
    expect(rec.closed).toBe(1);
  });

  it('never upscales a small photo', async () => {
    const { deps: d } = deps({ width: 800, height: 600 });
    expect(await downscaleToJpeg(original, d)).toMatchObject({ kind: 'ok', width: 800, height: 600 });
  });

  it('stops at the first quality that is at most 2 MB', async () => {
    const { deps: d, rec } = deps({ sizeFor: (q) => (q === 0.8 ? MAX_UPLOAD_BYTES + 1 : q === 0.6 ? MAX_UPLOAD_BYTES : 10) });
    const r = await downscaleToJpeg(original, d);
    expect(r).toMatchObject({ kind: 'ok', quality: 0.6 });
    expect(rec.qualities).toEqual([0.8, 0.6]);
  });

  it('too_big when every quality is over 2 MB', async () => {
    const { deps: d, rec } = deps({ sizeFor: () => MAX_UPLOAD_BYTES + 1 });
    expect(await downscaleToJpeg(original, d)).toEqual({ kind: 'too_big' });
    expect(rec.qualities).toEqual([0.8, 0.6, 0.5]);
  });

  it('cannot_decode when decoding fails, the size is broken, or nothing encodes', async () => {
    expect(await downscaleToJpeg(original, deps({ decodeFails: true }).deps)).toEqual({ kind: 'cannot_decode' });
    expect(await downscaleToJpeg(original, deps({ width: 0 }).deps)).toEqual({ kind: 'cannot_decode' });
    expect(await downscaleToJpeg(original, deps({ noContext: true }).deps)).toEqual({ kind: 'cannot_decode' });
    expect(await downscaleToJpeg(original, deps({ sizeFor: () => null }).deps)).toEqual({ kind: 'cannot_decode' });
  });

  it('the original file is never in the output', async () => {
    const r = await downscaleToJpeg(original, deps({}).deps);
    expect(r.kind).toBe('ok');
    if (r.kind === 'ok') {
      expect(r.blob).not.toBe(original);
      expect(r.blob.size).not.toBe(original.size);
    }
  });
});
