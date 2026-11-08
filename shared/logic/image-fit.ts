/**
 * Image sizing for Spellbound.
 *
 * Pure function; no I/O, no DOM references.
 *
 * Refs: SNAP-2.3.
 */

export type Size = { w: number; h: number };

/**
 * Scale (w, h) down so the longer side is at most `max`. Never upscales.
 * The other side is rounded and is at least 1.
 */
export function fitWithin(w: number, h: number, max: number): Size {
  const longer = Math.max(w, h);
  if (longer <= max) return { w, h };
  const scale = max / longer;
  return {
    w: Math.max(1, Math.round(w * scale)),
    h: Math.max(1, Math.round(h * scale)),
  };
}
