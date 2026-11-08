/**
 * Tests for image-sniff.ts. Property: P-SNIFF-1.
 */

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { sniffImageType } from './image-sniff.js';

const JPEG_SIG = [0xff, 0xd8, 0xff];
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

function startsWith(bytes: Uint8Array, sig: number[], offset = 0): boolean {
  return sig.every((b, i) => bytes[offset + i] === b);
}

/** Independent oracle for the documented rules. */
function expected(bytes: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (bytes.length >= 3 && startsWith(bytes, JPEG_SIG)) return 'image/jpeg';
  if (bytes.length >= 8 && startsWith(bytes, PNG_SIG)) return 'image/png';
  if (bytes.length >= 12 && startsWith(bytes, RIFF) && startsWith(bytes, WEBP, 8)) return 'image/webp';
  return null;
}

const tailArb = fc.uint8Array({ maxLength: 40 });

describe('sniffImageType — properties', () => {
  it('P-SNIFF-1: arbitrary bytes give the type of the matching signature, else null', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 64 }), (bytes) => {
        expect(sniffImageType(bytes)).toBe(expected(bytes));
      }),
      { numRuns: 500 },
    );
  });

  it('P-SNIFF-1: a signature followed by any bytes is always recognised', () => {
    fc.assert(
      fc.property(tailArb, fc.uint8Array({ minLength: 4, maxLength: 4 }), (tail, size) => {
        expect(sniffImageType(Uint8Array.from([...JPEG_SIG, ...tail]))).toBe('image/jpeg');
        expect(sniffImageType(Uint8Array.from([...PNG_SIG, ...tail]))).toBe('image/png');
        expect(sniffImageType(Uint8Array.from([...RIFF, ...size, ...WEBP, ...tail]))).toBe('image/webp');
      }),
    );
  });

  it('P-SNIFF-1: any strict prefix of a signature returns null', () => {
    const webpHead = [...RIFF, 0, 0, 0, 0, ...WEBP];
    for (const sig of [JPEG_SIG, PNG_SIG, webpHead]) {
      for (let n = 0; n < sig.length; n++) {
        expect(sniffImageType(Uint8Array.from(sig.slice(0, n)))).toBeNull();
      }
    }
  });
});

describe('sniffImageType — unit', () => {
  it('recognises minimal real headers', () => {
    expect(sniffImageType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]))).toBe('image/jpeg');
    expect(sniffImageType(Uint8Array.from([...PNG_SIG, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]))).toBe('image/png');
    expect(sniffImageType(Uint8Array.from([...RIFF, 0x24, 0, 0, 0, ...WEBP, 0x56, 0x50, 0x38, 0x20]))).toBe('image/webp');
  });

  it('rejects a GIF header', () => {
    const gif = new TextEncoder().encode('GIF89a\x01\x00\x01\x00');
    expect(sniffImageType(gif)).toBeNull();
  });

  it('rejects an HTML file', () => {
    expect(sniffImageType(new TextEncoder().encode('<!doctype html><html></html>'))).toBeNull();
  });

  it('rejects RIFF that is not WebP (for example WAV)', () => {
    const wav = Uint8Array.from([...RIFF, 0x24, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]);
    expect(sniffImageType(wav)).toBeNull();
  });

  it('rejects empty input', () => {
    expect(sniffImageType(new Uint8Array(0))).toBeNull();
  });
});
