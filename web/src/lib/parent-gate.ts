/**
 * parent-gate.ts — pure timing and sum logic for the parent gate.
 *
 * The gate is a speed bump for young children, not a security control
 * (SNAP-1.7). No I/O, no DOM.
 *
 * Refs: SNAP-1.3, SNAP-1.4; design 4.2. Properties: P-GATE-1, P-GATE-2.
 */

export const HOLD_MS = 2000;
export const SUM_MIN = 12;
export const SUM_MAX = 29;

export type HoldState = { progress: number; passed: boolean };

/**
 * `pressedAt` is when the hold started, or null when not held (a release
 * resets the hold by passing null).
 */
export function holdState(pressedAt: number | null, now: number): HoldState {
  if (pressedAt === null || !Number.isFinite(pressedAt) || !Number.isFinite(now)) {
    return { progress: 0, passed: false };
  }
  const elapsed = now - pressedAt;
  return {
    progress: Math.min(1, Math.max(0, elapsed / HOLD_MS)),
    passed: elapsed >= HOLD_MS,
  };
}

export type Sum = { a: number; b: number; answer: number };

function pick(rng: () => number): number {
  const r = rng();
  const span = SUM_MAX - SUM_MIN + 1;
  const i = Number.isFinite(r) ? Math.floor(r * span) : 0;
  return SUM_MIN + Math.min(span - 1, Math.max(0, i));
}

/** Two whole numbers in 12..29. `rng` returns values in [0, 1); bad values are clamped. */
export function makeSum(rng: () => number): Sum {
  const a = pick(rng);
  const b = pick(rng);
  return { a, b, answer: a + b };
}

/** True only for a trimmed decimal integer equal to the answer. */
export function checkSum(sum: Sum, input: string): boolean {
  const t = input.trim();
  if (!/^[0-9]{1,4}$/.test(t)) return false;
  return Number.parseInt(t, 10) === sum.answer;
}
