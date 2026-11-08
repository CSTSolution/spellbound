/**
 * Provider-facing types that the rest of the server (and the tests) use.
 *
 * This file does NOT import the Anthropic SDK. The app and every test import
 * these types from here, so the SDK is loaded by `anthropic-client.ts` only
 * (SNAP-15.3). `anthropic-client.ts` re-exports everything below.
 *
 * Refs: SNAP-12.7, SNAP-15.3; design section 3.10.
 */

import type { WordsRequest } from '../guards/scope.js';

/** How a provider call failed. Carries no message, headers or body (SNAP-12.7). */
export type ProviderErrorKind = 'rate_limited' | 'status' | 'timeout' | 'connection' | 'unknown';

export class ProviderError extends Error {
  readonly kind: ProviderErrorKind;
  readonly status: number | undefined;

  constructor(kind: ProviderErrorKind, status?: number) {
    // The message is fixed text, so nothing from the provider can leak through it.
    super('provider_error');
    this.name = 'ProviderError';
    this.kind = kind;
    this.status = status;
  }
}

/** The only parts of a provider reply the server reads. */
export type ProviderResponse = {
  stop_reason: string | null;
  content: ReadonlyArray<{ type: string; text?: string }>;
  /** Total input tokens (cache tokens included) and output tokens. */
  usage: { input: number; output: number };
};

/** What the route needs from a client. Tests pass a fake with this shape. */
export interface AnthropicLike {
  messages: {
    /** Throws `ProviderError` only. */
    create(args: WordsRequest): Promise<ProviderResponse>;
  };
}

/**
 * Refund rule (design 3.7, SNAP-9.9): true only when the error proves the
 * provider did not bill the call, so the budget reservation can be released.
 *  - an HTTP 4xx rejection (`status` or `rate_limited` with status 400..499);
 *  - a connection error that is not a timeout (no request reached the model).
 * Timeouts, 5xx, `unknown` and anything that is not a ProviderError keep the
 * reservation as the cost, because usage is unknown.
 */
export function providerNeverBilled(error: unknown): boolean {
  if (!(error instanceof ProviderError)) return false;
  if (error.kind === 'connection') return true;
  if (error.kind === 'status' || error.kind === 'rate_limited') {
    const s = error.status;
    return typeof s === 'number' && Number.isInteger(s) && s >= 400 && s <= 499;
  }
  return false;
}
