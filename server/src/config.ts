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
  /** /api/say limits, kept apart from the photo limits (VOICE-4.5). */
  sayDevicePerMin: number;
  sayDevicePerDay: number;
  sayIpPerMin: number;
  sayIpPerDay: number;
};

export type Config = {
  /** Kill switch for /api/say: VOICE_DISABLED=1 (VOICE-4.2). */
  voiceDisabled: boolean;
  /** Loopback `http:` URL of the voice worker, or '' when missing or not accepted (VOICE-7.1). */
  voiceWorkerUrl: string;
  /** Worker calls allowed per UTC day (VOICE-6.4). */
  voiceDailySynthCap: number;
  /** Most clips kept on disk (VOICE-5.3). */
  voiceCacheMaxFiles: number;
  /** Directory of the clip cache (VOICE-5.1). */
  voiceCacheDir: string;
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
  sayDevicePerMin: 30,
  sayDevicePerDay: 300,
  sayIpPerMin: 60,
  sayIpPerDay: 1000,
};

export const DEFAULT_VOICE_DAILY_SYNTH_CAP = 2000;
export const DEFAULT_VOICE_CACHE_MAX_FILES = 5000;
export const DEFAULT_VOICE_CACHE_DIR = 'server/data/voice';

/**
 * The worker URL, only if it is `http:` on 127.0.0.1, localhost or [::1]
 * (VOICE-7.1). Anything else gives ''. Returns the origin without a path.
 */
export function parseWorkerUrl(raw: string | undefined): string {
  const s = raw?.trim() ?? '';
  if (s === '') return '';
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return '';
  }
  if (url.protocol !== 'http:') return '';
  if (url.username !== '' || url.password !== '') return '';
  if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost' && url.hostname !== '[::1]') return '';
  return url.origin;
}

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
    sayDevicePerMin: parsePositiveInt(env['LIMIT_SAY_DEVICE_PER_MIN'], d.sayDevicePerMin),
    sayDevicePerDay: parsePositiveInt(env['LIMIT_SAY_DEVICE_PER_DAY'], d.sayDevicePerDay),
    sayIpPerMin: parsePositiveInt(env['LIMIT_SAY_IP_PER_MIN'], d.sayIpPerMin),
    sayIpPerDay: parsePositiveInt(env['LIMIT_SAY_IP_PER_DAY'], d.sayIpPerDay),
  };

  const port = parsePositiveInt(env['PORT'], 3001);

  return {
    voiceDisabled: env['VOICE_DISABLED']?.trim() === '1',
    voiceWorkerUrl: parseWorkerUrl(env['VOICE_WORKER_URL']),
    voiceDailySynthCap: parsePositiveInt(env['VOICE_DAILY_SYNTH_CAP'], DEFAULT_VOICE_DAILY_SYNTH_CAP),
    voiceCacheMaxFiles: parsePositiveInt(env['VOICE_CACHE_MAX_FILES'], DEFAULT_VOICE_CACHE_MAX_FILES),
    voiceCacheDir: nonEmpty(env['VOICE_CACHE_DIR'], DEFAULT_VOICE_CACHE_DIR),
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
