/**
 * The ONLY file that imports `@anthropic-ai/sdk`. No test imports it.
 *
 * SDK facts (read from node_modules/@anthropic-ai/sdk 1.3.0, not assumed):
 *  - `new Anthropic({ apiKey, timeout, maxRetries, baseURL })`; `timeout` is
 *    in milliseconds, `maxRetries` defaults to 2 (we set 0: one upload is one
 *    billed call).
 *  - `baseURL` and some credentials default to environment variables
 *    (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`). We pass `baseURL` and
 *    `apiKey` explicitly so a stray variable cannot redirect the key.
 *  - `messages.create` params include `thinking` and `output_config`
 *    (`effort`, `format: json_schema`), so our request needs no cast.
 *  - There is NO `APIStatusError` class in 1.3.0. HTTP errors are `APIError`
 *    subclasses (`RateLimitError`, `BadRequestError`, ...) with a numeric
 *    `status`. `APIConnectionError` (and `APIConnectionTimeoutError`) also
 *    extend `APIError`, with `status` undefined. So the order is:
 *    `RateLimitError`, then `APIConnectionTimeoutError`, then
 *    `APIConnectionError`, then `APIError` with a numeric status, then
 *    anything else.
 *
 * Errors become a `ProviderError` with a kind and a status only: no message,
 * headers or body ever leave this file (SNAP-12.7).
 *
 * Refs: SNAP-10.6, SNAP-12.7, SNAP-15.3.
 */

import Anthropic, { APIConnectionError, APIConnectionTimeoutError, APIError, RateLimitError } from '@anthropic-ai/sdk';
import { ProviderError, type AnthropicLike, type ProviderResponse } from './provider.js';
import type { WordsRequest } from '../guards/scope.js';

export { ProviderError } from './provider.js';
export type { AnthropicLike, ProviderErrorKind, ProviderResponse } from './provider.js';

export const REQUEST_TIMEOUT_MS = 30_000;
const API_BASE_URL = 'https://api.anthropic.com';

/** Map any thrown value to a ProviderError. Most specific class first. */
export function toProviderError(error: unknown): ProviderError {
  if (error instanceof RateLimitError) return new ProviderError('rate_limited', error.status);
  // Timeout before connection: APIConnectionTimeoutError extends APIConnectionError.
  // A timeout may have reached the model (charged); a plain connection error did not (refunded).
  if (error instanceof APIConnectionTimeoutError) return new ProviderError('timeout');
  if (error instanceof APIConnectionError) return new ProviderError('connection');
  if (error instanceof APIError && typeof error.status === 'number') return new ProviderError('status', error.status);
  return new ProviderError('unknown');
}

export function createAnthropicClient(apiKey: string): AnthropicLike {
  const sdk = new Anthropic({
    apiKey,
    baseURL: API_BASE_URL,
    timeout: REQUEST_TIMEOUT_MS,
    maxRetries: 0,
  });

  return {
    messages: {
      async create(args: WordsRequest): Promise<ProviderResponse> {
        try {
          const message = await sdk.messages.create(args);
          const content: Array<{ type: string; text?: string }> = [];
          for (const block of message.content) {
            content.push(block.type === 'text' ? { type: 'text', text: block.text } : { type: block.type });
          }
          const u = message.usage;
          return {
            stop_reason: message.stop_reason,
            content,
            usage: {
              input: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
              output: u.output_tokens,
            },
          };
        } catch (error) {
          throw toProviderError(error);
        }
      },
    },
  };
}
