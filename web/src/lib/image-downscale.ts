/**
 * image-downscale.ts — turn the parent's photo into a small JPEG.
 *
 * Decode with the EXIF orientation applied, scale so the longest side is at
 * most 1600 px (never upscale), draw to a canvas, and encode JPEG at 0.8,
 * then 0.6, then 0.5 until it is at most 2 MB. Only the canvas output is
 * returned, so the original file, its EXIF data and any GPS location are
 * never uploaded (SNAP-2.5).
 *
 * The browser APIs are injected so tests can fake them.
 *
 * Refs: SNAP-2.3 to SNAP-2.6; design 4.3 step 2.
 */

import { fitWithin } from '../../../shared/logic/image-fit.js';

export const MAX_SIDE = 1600;
export const MAX_UPLOAD_BYTES = 2_097_152;
export const QUALITY_LADDER: readonly number[] = [0.8, 0.6, 0.5];

export type DecodedImage = { width: number; height: number; close?: () => void };

export type CanvasLike = {
  width: number;
  height: number;
  getContext(kind: '2d'): { drawImage(image: DecodedImage, dx: number, dy: number, dw: number, dh: number): void } | null;
  toBlob(callback: (blob: Blob | null) => void, type: string, quality: number): void;
};

export type DownscaleDeps = {
  decode: (file: Blob) => Promise<DecodedImage>;
  createCanvas: () => CanvasLike;
};

export type DownscaleResult =
  | { kind: 'ok'; blob: Blob; width: number; height: number; quality: number }
  | { kind: 'too_big' }
  | { kind: 'cannot_decode' };

function encode(canvas: CanvasLike, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality);
    } catch {
      resolve(null);
    }
  });
}

/** Browser defaults: createImageBitmap with EXIF orientation, and a DOM canvas. */
export function browserDownscaleDeps(): DownscaleDeps {
  return {
    decode: (file) =>
      createImageBitmap(file, { imageOrientation: 'from-image' }) as unknown as Promise<DecodedImage>,
    createCanvas: () => document.createElement('canvas') as unknown as CanvasLike,
  };
}

export async function downscaleToJpeg(file: Blob, deps: DownscaleDeps = browserDownscaleDeps()): Promise<DownscaleResult> {
  let image: DecodedImage;
  try {
    image = await deps.decode(file);
  } catch {
    return { kind: 'cannot_decode' };
  }

  try {
    const w0 = image.width;
    const h0 = image.height;
    if (!Number.isFinite(w0) || !Number.isFinite(h0) || w0 < 1 || h0 < 1) return { kind: 'cannot_decode' };
    const { w, h } = fitWithin(Math.round(w0), Math.round(h0), MAX_SIDE);

    const canvas = deps.createCanvas();
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx === null) return { kind: 'cannot_decode' };
    ctx.drawImage(image, 0, 0, w, h);

    let encodedAny = false;
    for (const quality of QUALITY_LADDER) {
      const blob = await encode(canvas, quality);
      if (blob === null) continue;
      encodedAny = true;
      if (blob.size <= MAX_UPLOAD_BYTES) return { kind: 'ok', blob, width: w, height: h, quality };
    }
    return encodedAny ? { kind: 'too_big' } : { kind: 'cannot_decode' };
  } catch {
    return { kind: 'cannot_decode' };
  } finally {
    try {
      image.close?.();
    } catch {
      // ignore
    }
  }
}
