// Copyright 1822 LACROSSE LLC
// Small WebCrypto helpers: random tokens, SHA-256, base64url and a constant-time compare.

export function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Decodes base64url (no padding). Returns null on any character outside the alphabet. */
export function fromBase64url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** `bytes` random bytes (default 32, 256 bits) as base64url. */
export function randomToken(bytes = 32): string {
  return base64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

/** SHA-256 as 64 lower-case hex characters (the form stored for session tokens, SEC2). */
export async function sha256Hex(text: string): Promise<string> {
  return Array.from(await sha256(text), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Constant-time string equality. Both sides are hashed first, so the compare always runs over 32
 * bytes and neither the length nor the position of the first difference leaks through timing.
 */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([sha256(a), sha256(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/**
 * Imported HMAC keys, kept for the life of the isolate (WP7 perf: importKey ran on every form
 * token and network hash). The map holds the same secrets the Worker's env already holds, as
 * non-extractable CryptoKeys; it never leaves memory. Emptied past 8 distinct keys.
 */
const hmacKeys = new Map<string, Promise<CryptoKey>>();

function hmacKey(key: string): Promise<CryptoKey> {
  let k = hmacKeys.get(key);
  if (k === undefined) {
    if (hmacKeys.size >= 8) hmacKeys.clear();
    k = crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(key),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    // A failed import is not kept, so the next call tries again.
    k.catch(() => hmacKeys.delete(key));
    hmacKeys.set(key, k);
  }
  return k;
}

/** HMAC-SHA256 of `message` under `key` (both UTF-8 text). */
export async function hmacSha256(key: string, message: string): Promise<Uint8Array> {
  const k = await hmacKey(key);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(message)));
}

/** Bytes as lower-case hex. */
export function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
