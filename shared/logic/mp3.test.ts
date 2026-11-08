import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { MAX_SAY_BYTES, checkSayAudio, isMp3Bytes } from './mp3.js';

const bytes = (...n: number[]): Uint8Array => Uint8Array.from(n);
const withLength = (head: number[], len: number): Uint8Array => {
  const out = new Uint8Array(len);
  out.set(head.slice(0, len));
  return out;
};

describe('isMp3Bytes', () => {
  it('accepts an ID3 tag', () => {
    expect(isMp3Bytes(bytes(0x49, 0x44, 0x33, 4, 0))).toBe(true);
  });
  it('accepts frame syncs', () => {
    expect(isMp3Bytes(bytes(0xff, 0xfb, 0x90))).toBe(true);
    expect(isMp3Bytes(bytes(0xff, 0xf3, 0x90))).toBe(true);
  });
  it('rejects RIFF, HTML and empty', () => {
    expect(isMp3Bytes(new TextEncoder().encode('RIFF....WAVE'))).toBe(false);
    expect(isMp3Bytes(new TextEncoder().encode('<html>'))).toBe(false);
    expect(isMp3Bytes(new Uint8Array(0))).toBe(false);
    expect(isMp3Bytes(bytes(0xff))).toBe(false);
    expect(isMp3Bytes(bytes(0xff, 0x1f))).toBe(false);
  });
});

describe('checkSayAudio', () => {
  it('accepts the maximum size and rejects one more byte', () => {
    expect(checkSayAudio(withLength([0xff, 0xfb], MAX_SAY_BYTES))).toBe(true);
    expect(checkSayAudio(withLength([0xff, 0xfb], MAX_SAY_BYTES + 1))).toBe(false);
  });
  it('rejects empty bytes', () => {
    expect(checkSayAudio(new Uint8Array(0))).toBe(false);
  });
});

describe('P7: checkSayAudio properties', () => {
  const startsLikeMp3 = (b: Uint8Array): boolean =>
    (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) ||
    (b[0] === 0xff && b[1] !== undefined && (b[1] & 0xe0) === 0xe0);

  it('accepts only the right length and signature', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 64 }), (arr) => {
        const expected = arr.length >= 1 && startsLikeMp3(arr);
        expect(checkSayAudio(arr)).toBe(expected);
      }),
    );
  });
  it('stays accepted when extra bytes are added within the limit', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 100 }), (extra) => {
        const base = bytes(0xff, 0xfb, 0x90);
        const joined = new Uint8Array(base.length + extra.length);
        joined.set(base);
        joined.set(extra, base.length);
        expect(checkSayAudio(joined)).toBe(true);
      }),
    );
  });
  it('rejects anything longer than the limit', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 5000 }), (more) => {
        expect(checkSayAudio(withLength([0xff, 0xfb], MAX_SAY_BYTES + more))).toBe(false);
      }),
      { numRuns: 20 },
    );
  });
});
