/**
 * Server configuration.
 *
 * `parseConfig` is pure: it takes an env-like object and returns a Config.
 * It never throws. Anything missing or invalid fails closed:
 *  - `aiAvailable` is true only when the provider key, the daily budget and
 *    both prices are valid (SNAP-9.10).
 *  - `tokensAvailable` is true only when DEVICE_TOKEN_SECRET is at least
 *    32 bytes (SNAP-8.5).
 *  - `aiDisabled` is the kill switch: AI_DISABLED=1 (SNAP-9.1).
 *
 * Refs: SNAP-8.5, SNAP-9.1, SNAP-9.10, SNAP-9.13.
 */

export type EnvLike = Readonly<Record<string, string | undefined>>;

export type Limits = {
  devicePerMin: number;
  devicePerDay: number;
  ipPerMin: number;
  ipPerDay: number;
  mintPerHour: number;
  mintPerDay: number;
  strikesDevice: number;
  strikesIp: number;
  maxKeys: number;
};

export type Config = {
  /** Kill switch: AI_DISABLED=1. */
  aiDisabled: boolean;
  /** Key, budget and both prices are valid. */
  aiAvailable: boolean;
  /** DEVICE_TOKEN_SECRET is at least 32 bytes. */
  tokensAvailable: boolean;
  /** Empty string when missing. Never log this. */
  anthropicApiKey: string;
  /** Empty string when missing. Never log this. */
  deviceTokenSecret: string;
  /** 0 when invalid. */
  dailyBudgetUsd: number;
  priceInPerMTok: number;
  priceOutPerMTok: number;
  budgetFile: string;
  port: number;
  host: string;
  limits: Limits;
};

export const MIN_SECRET_BYTES = 32;
export const DEFAULT_BUDGET_FILE = 'server/data/budget.json';
/** Loopback IPv4: the server must not be reachable except through the reverse proxy (design D9). */
export const DEFAULT_HOST = '127.0.0.1';

export const DEFAULT_LIMITS: Readonly<Limits> = {
  devicePerMin: 3,
  devicePerDay: 10,
  ipPerMin: 10,
  ipPerDay: 50,
  mintPerHour: 5,
  mintPerDay: 20,
  strikesDevice: 5,
  strikesIp: 10,
  maxKeys: 10_000,
};

/** A finite number greater than zero, or null. */
function parsePositiveNumber(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const s = raw.trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** A positive safe integer written in plain digits, or the fallback. */
function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const s = raw.trim();
  if (!/^\d{1,15}$/.test(s)) return fallback;
  const n = Number(s);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

function nonEmpty(raw: string | undefined, fallback: string): string {
  const s = raw?.trim() ?? '';
  return s === '' ? fallback : s;
}

export function parseConfig(env: EnvLike): Config {
  const apiKey = (env['ANTHROPIC_API_KEY'] ?? '').trim();
  const secret = env['DEVICE_TOKEN_SECRET'] ?? '';

  const budget = parsePositiveNumber(env['AI_DAILY_BUDGET_USD']);
  const priceIn = parsePositiveNumber(env['AI_PRICE_IN_USD_PER_MTOK']);
  const priceOut = parsePositiveNumber(env['AI_PRICE_OUT_USD_PER_MTOK']);

  const aiAvailable = apiKey !== '' && budget !== null && priceIn !== null && priceOut !== null;
  const tokensAvailable = Buffer.byteLength(secret, 'utf8') >= MIN_SECRET_BYTES;

  const d = DEFAULT_LIMITS;
  const limits: Limits = {
    devicePerMin: parsePositiveInt(env['LIMIT_DEVICE_PER_MIN'], d.devicePerMin),
    devicePerDay: parsePositiveInt(env['LIMIT_DEVICE_PER_DAY'], d.devicePerDay),
    ipPerMin: parsePositiveInt(env['LIMIT_IP_PER_MIN'], d.ipPerMin),
    ipPerDay: parsePositiveInt(env['LIMIT_IP_PER_DAY'], d.ipPerDay),
    mintPerHour: parsePositiveInt(env['LIMIT_MINT_PER_HOUR'], d.mintPerHour),
    mintPerDay: parsePositiveInt(env['LIMIT_MINT_PER_DAY'], d.mintPerDay),
    strikesDevice: parsePositiveInt(env['LIMIT_STRIKES_DEVICE'], d.strikesDevice),
    strikesIp: parsePositiveInt(env['LIMIT_STRIKES_IP'], d.strikesIp),
    maxKeys: parsePositiveInt(env['LIMIT_MAX_KEYS'], d.maxKeys),
  };

  const port = parsePositiveInt(env['PORT'], 3001);

  return {
    aiDisabled: env['AI_DISABLED']?.trim() === '1',
    aiAvailable,
    tokensAvailable,
    anthropicApiKey: apiKey,
    deviceTokenSecret: secret,
    dailyBudgetUsd: budget ?? 0,
    priceInPerMTok: priceIn ?? 0,
    priceOutPerMTok: priceOut ?? 0,
    budgetFile: nonEmpty(env['BUDGET_FILE'], DEFAULT_BUDGET_FILE),
    port: port <= 65535 ? port : 3001,
    host: nonEmpty(env['HOST'], DEFAULT_HOST),
    limits,
  };
}
