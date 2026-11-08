/**
 * Typed wrapper around the vendored CST AI endpoint guard.
 *
 * The vendored file (server/vendor/ai-endpoint-guard/guard.mjs) is plain
 * JavaScript and stays unchanged. This file gives the pieces we use explicit
 * TypeScript signatures. Layer 3 helpers (`precheck`, `precheckAll`,
 * `wrapUser`) are deliberately not re-exported: /api/wordlist runs no model
 * pre-check (SNAP-11).
 *
 * Refs: SNAP-10.1, SNAP-12.2; design D6.
 */

import * as guard from '../../vendor/ai-endpoint-guard/guard.mjs';

/** Marker the model is told to emit when asked to leave its job. */
export const REFUSAL_MARKER: string = guard.REFUSAL_MARKER;

/** Build the system prompt: task, standing rules, and a confidential canary line. */
export const scopedSystem: (taskSpec: string, canary: string) => string = guard.scopedSystem;

/** A fresh random canary string for one request. */
export const newCanary: () => string = guard.newCanary;

/** `[ok, reason]`: reason is "ok", "prompt_leak", "out_of_scope", "secret_pattern" or "code_in_output". */
export type OutputCheck = readonly [ok: boolean, reason: string];

/** Layer 4 text check. Fails closed if the guard returns something unexpected. */
export function checkOutput(text: string, canary: string): OutputCheck {
  const result: unknown = guard.checkOutput(text, canary);
  if (Array.isArray(result) && result.length >= 2 && typeof result[0] === 'boolean') {
    return [result[0], String(result[1])];
  }
  return [false, 'check_error'];
}
