/**
 * clock.ts — a tiny timers dependency, so tests can use fake timers.
 *
 * The default calls the global `setTimeout` / `clearTimeout` at the moment
 * of use (not when this module loads), so `vi.useFakeTimers()` works even
 * when it is called after the import.
 *
 * Refs: snap-slow-read bugfix spec.
 */

export type Clock = {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

export const defaultClock: Clock = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};
