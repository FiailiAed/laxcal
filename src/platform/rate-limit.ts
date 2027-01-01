// Copyright 1822 LACROSSE LLC
// SEC5: the client network key for "10 holds per IP per hour". The count itself is a guarded
// statement in the claim batch (src/db/claims.ts); this file only decides which network a request
// comes from and hashes it, so no raw IP is ever stored (SEC10, D1 holds only the HMAC).
import { hex, hmacSha256 } from "./crypto.ts";

/** Shorter keys are treated as missing, so a placeholder can never be mistaken for a key. */
export const MIN_KEY_LENGTH = 16;

export function usableKey(key: string | undefined): key is string {
  return typeof key === "string" && key.length >= MIN_KEY_LENGTH;
}

/**
 * The client IP as Cloudflare reports it. Only `CF-Connecting-IP` is read: Cloudflare sets it on
 * every request it proxies and a client cannot forge it. `X-Forwarded-For` is never trusted (a
 * client can send any value). Without the header (local tools), every request shares one bucket.
 */
export function clientIp(header: (name: string) => string | undefined): string {
  return header("CF-Connecting-IP")?.trim() || "unknown";
}

/** The eight 16-bit groups of an IPv6 address, or null when it is not one. */
function ipv6Groups(ip: string): number[] | null {
  let text = ip.toLowerCase();
  // An embedded IPv4 tail (::ffff:192.0.2.1) becomes two groups.
  const v4 = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (v4) {
    const o = v4.slice(2).map(Number);
    if (o.some((n) => n > 255)) return null;
    const [a = 0, b = 0, c = 0, d = 0] = o;
    text = `${v4[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const part = (s: string | undefined) => (s ? s.split(":") : []);
  const head = part(halves[0]);
  const tail = part(halves[1]);
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (!all.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.map((g) => Number.parseInt(g, 16));
}

/**
 * The network a limit applies to. An IPv4 address is its own network. An IPv6 address is reduced
 * to its /64, because one subscriber normally holds a whole /64 and could otherwise use a new
 * address for every request. Anything else is used as it is.
 */
export function networkOf(ip: string): string {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip;
  const groups = ipv6Groups(ip);
  if (!groups) return ip;
  return `${groups
    .slice(0, 4)
    .map((g) => g.toString(16))
    .join(":")}::/64`;
}

/** HMAC-SHA256 of the client's network under RATE_LIMIT_KEY, 64 hex characters. */
export async function networkHash(key: string, ip: string): Promise<string> {
  return hex(await hmacSha256(key, `laxcal-hold-rate:${networkOf(ip)}`));
}
