/**
 * Image type detection from magic bytes only.
 *
 *   JPEG  FF D8 FF
 *   PNG   89 50 4E 47 0D 0A 1A 0A
 *   WebP  "RIFF" + 4 bytes + "WEBP"
 *
 * The declared MIME type of an upload is never trusted; the type returned
 * here is what goes to the provider as `media_type`.
 *
 * Refs: SNAP-9.8, SNAP-10.2; design section 3.6.
 */

export type SniffedType = 'image/jpeg' | 'image/png' | 'image/webp';

export const ALLOWED_IMAGE_TYPES: readonly SniffedType[] = ['image/jpeg', 'image/png', 'image/webp'];

const JPEG = [0xff, 0xd8, 0xff] as const;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const RIFF = [0x52, 0x49, 0x46, 0x46] as const;
const WEBP = [0x57, 0x45, 0x42, 0x50] as const;

function matchesAt(bytes: Uint8Array, offset: number, signature: readonly number[]): boolean {
  if (bytes.length < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i++) {
    if (bytes[offset + i] !== signature[i]) return false;
  }
  return true;
}

export function sniffImageType(bytes: Uint8Array): SniffedType | null {
  if (matchesAt(bytes, 0, JPEG)) return 'image/jpeg';
  if (matchesAt(bytes, 0, PNG)) return 'image/png';
  if (matchesAt(bytes, 0, RIFF) && matchesAt(bytes, 8, WEBP)) return 'image/webp';
  return null;
}
