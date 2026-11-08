/**
 * Structured JSON-line logging.
 *
 * Rules (SNAP-13.2): never log the provider key, the token secret, tokens,
 * images, prompts, canaries, raw model output, raw IP addresses or provider
 * error messages. Entries carry hashes and codes only. `redact()` is a second
 * safety net applied to every string field.
 *
 * Refs: SNAP-13.1, SNAP-13.2.
 */

import { createHmac } from 'node:crypto';

/** One line per /api/wordlist and /api/device request. */
export type LogEntry = {
  ts: string;
  route: string;
  status: number;
  /** Reason code, e.g. "ok", "unauthorized", "prompt_leak". */
  verdict: string;
  /** First 12 hex chars of an HMAC, or "none". */
  deviceHash: string;
  /** First 12 hex chars of an HMAC, or "none". */
  ipHash: string;
  inTok: number;
  outTok: number;
  costUsd: number;
  latencyMs: number;
  stopReason: string;
  providerKind?: string;
  providerStatus?: number;
  /** /api/say only: did the clip come from the cache (VOICE-8.1). */
  cache?: 'hit' | 'miss' | 'none';
};

export type LogFields = Readonly<Record<string, string | number | boolean>>;

export interface Logger {
  /** One request line. */
  request(entry: LogEntry): void;
  /** Operational event (startup, storage problems). Fields must hold no secrets. */
  info(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
}

const KEY_PATTERNS: readonly RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{10,}/g,
  /sk-proj-[A-Za-z0-9_-]{10,}/g,
  /sk-[A-Za-z0-9]{32,}/g,
  /AIza[0-9A-Za-z_-]{30,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  /sb1\.[A-Za-z0-9_-]+\.\d+\.[A-Za-z0-9_-]+/g,
];

const REDACTED = '[redacted]';

/** Replace key patterns, device tokens and the given secrets with "[redacted]". */
export function redact(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret !== '') out = out.split(secret).join(REDACTED);
  }
  for (const pattern of KEY_PATTERNS) out = out.replace(pattern, REDACTED);
  return out;
}

/**
 * Stable short hash for log correlation: first 12 hex chars of
 * HMAC-SHA256(secret, `${label}:${value}`). Not reversible without the secret.
 */
export function hashId(secret: string, label: string, value: string): string {
  return createHmac('sha256', secret).update(`${label}:${value}`).digest('hex').slice(0, 12);
}

export type JsonLoggerOptions = {
  /** Receives one finished JSON line (no trailing newline). */
  write: (line: string) => void;
  /** Values that must never appear in a line (key, token secret). */
  secrets?: readonly string[];
};

function redactValue(value: unknown, secrets: readonly string[]): unknown {
  return typeof value === 'string' ? redact(value, secrets) : value;
}

export function createJsonLogger(options: JsonLoggerOptions): Logger {
  const secrets = options.secrets ?? [];

  const emit = (record: Record<string, unknown>): void => {
    const safe: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(record)) safe[k] = redactValue(v, secrets);
    options.write(JSON.stringify(safe));
  };

  return {
    request(entry) {
      emit({ ...entry });
    },
    info(event, fields) {
      emit({ ts: new Date().toISOString(), level: 'info', event, ...fields });
    },
    error(event, fields) {
      emit({ ts: new Date().toISOString(), level: 'error', event, ...fields });
    },
  };
}
