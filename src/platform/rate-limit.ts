// Copyright 1822 LACROSSE LLC
// SEC5: the client network keys for the hold limits: 10 per /64 (or IPv4 address) and 30 per /48
// (or IPv4 address) per rolling hour. The counts are guarded statements in the claim batch
// (src/db/claims.ts); this file only decides which networks a request comes from and hashes them,
// so no raw IP is ever stored (SEC10: D1 holds only HMACs). It also decides whether a Worker
// secret is usable as a key at all.
import { hex, hmacSha256 } from "./crypto.ts";

/** Keys shorter than this are treated as missing. The staging and preview keys are 43 characters. */
export const MIN_KEY_LENGTH = 32;

/**
 * The value .dev.vars.example and the Workers tests use for RATE_LIMIT_KEY and FORM_TOKEN_KEY.
 * It is public, so it works only for requests to this machine (localhost, 127.0.0.1, [::1]):
 * a Worker deployed with it by mistake fails closed instead of signing with a known key.
 */
export const DEV_PLACEHOLDER_KEY = "not-a-secret-not-a-secret-not-a-secret"; // gitleaks:allow

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** True when `key` may sign or hash for a request to `host` (a URL hostname). */
export function usableKey(key: string | undefined, host: string): key is string {
  if (typeof key !== "string" || key.length < MIN_KEY_LENGTH) return false;
  // Any key containing the placeholder's words, with or without surrounding whitespace or other
  // padding, is the public placeholder: accepted only for requests to this machine.
  return !key.includes("not-a-secret") || LOCAL_HOSTS.has(host);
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

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** An IPv6 prefix of `n` groups, written like "2001:db8:1::/48". */
const prefix = (groups: number[], n: number) =>
  `${groups
    .slice(0, n)
    .map((g) => g.toString(16))
    .join(":")}::/${n * 16}`;

/**
 * The address as IPv4 or IPv6 groups. An IPv4-mapped IPv6 address (::ffff:a.b.c.d, or its hex
 * form ::ffff:c000:201) is the IPv4 address it maps, so it shares that address's buckets.
 */
function parse(ip: string): { v4: string } | { v6: number[] } | null {
  if (IPV4.test(ip)) return { v4: ip };
  const groups = ipv6Groups(ip);
  if (!groups) return null;
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    const [hi = 0, lo = 0] = groups.slice(6);
    return { v4: [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".") };
  }
  return { v6: groups };
}

/**
 * The network the per-network limit applies to. An IPv4 address is its own network. An IPv6
 * address is reduced to its /64, because one subscriber normally holds a whole /64 and could
 * otherwise use a new address for every request. Anything else is used as it is.
 */
export function networkOf(ip: string): string {
  const a = parse(ip);
  if (!a) return ip;
  return "v4" in a ? a.v4 : prefix(a.v6, 4);
}

/**
 * The wide network (WP7 security review M1): an IPv6 /48, the usual size of one site's block,
 * so 65,536 /64s of one subscriber share a bucket. An IPv4 address stays its own.
 */
export function wideNetworkOf(ip: string): string {
  const a = parse(ip);
  if (!a) return ip;
  return "v4" in a ? a.v4 : prefix(a.v6, 3);
}

/** HMACs of the client's network and wide network under RATE_LIMIT_KEY, 64 hex characters each. */
export async function networkHashes(
  key: string,
  ip: string,
): Promise<{ narrow: string; wide: string }> {
  const [narrow, wide] = await Promise.all([
    hmacSha256(key, `laxcal-hold-rate:${networkOf(ip)}`),
    hmacSha256(key, `laxcal-hold-rate-wide:${wideNetworkOf(ip)}`),
  ]);
  return { narrow: hex(narrow), wide: hex(wide) };
}
