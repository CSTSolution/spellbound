/**
 * Client IP rule.
 *
 * The only trusted source is the `X-Client-IP` header that our Caddy sets
 * (it overwrites any client-supplied value). Every other IP header and the
 * socket address are ignored. A missing or invalid value maps to the single
 * shared key `unknown`.
 *
 * Refs: SNAP-9.2; design section 2 (Caddy requirement).
 */

import { isIP } from 'node:net';

export const UNKNOWN_IP = 'unknown';

/** Longest textual IPv6 address (IPv4-mapped, fully expanded) is 45 chars. */
const MAX_IP_CHARS = 45;

export function clientIp(headers: Headers): string {
  const raw = headers.get('x-client-ip');
  if (raw === null) return UNKNOWN_IP;
  if (raw.length === 0 || raw.length > MAX_IP_CHARS) return UNKNOWN_IP;
  // Zone ids ("fe80::1%eth0") are never a remote client address.
  if (raw.includes('%')) return UNKNOWN_IP;
  if (isIP(raw) === 0) return UNKNOWN_IP;
  return raw.toLowerCase();
}
