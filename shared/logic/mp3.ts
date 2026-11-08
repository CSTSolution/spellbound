/**
 * MP3 signature and size check. Pure; no I/O.
 *
 * Used for every audio payload that is served, cached or decoded, so that an
 * HTML page (for example the dev server answering a missing file) or a
 * huge payload never reaches the decoder.
 *
 * Refs: VOICE-7.3, VOICE-9.9, VOICE-9.10.
 */

/** Largest accepted `/api/say` payload (and any fetched clip). */
export const MAX_SAY_BYTES = 200 * 1024;

/** True if the bytes start with an ID3 tag or an MPEG frame sync. */
export function isMp3Bytes(bytes: Uint8Array): boolean {
  if (bytes.length < 2) return false;
  const b0 = bytes[0];
  const b1 = bytes[1];
  const b2 = bytes[2];
  // "ID3"
  if (b0 === 0x49 && b1 === 0x44 && b2 === 0x33) return true;
  // Frame sync: 0xFF then a byte whose top 3 bits are set.
  return b0 === 0xff && b1 !== undefined && (b1 & 0xe0) === 0xe0;
}

/** True if the length is 1..MAX_SAY_BYTES and the bytes look like MP3. */
export function checkSayAudio(bytes: Uint8Array): boolean {
  return bytes.length >= 1 && bytes.length <= MAX_SAY_BYTES && isMp3Bytes(bytes);
}
