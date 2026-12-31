// Copyright 1822 LACROSSE LLC
// The two cookies LAXCAL sets. Both use the `__Host-` prefix, so the browser only accepts them
// with Secure, Path=/ and no Domain: a sibling subdomain cannot set or overwrite them.
// https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie#cookie_prefixes

/** SEC2: the session cookie. Holds a 256-bit random token; D1 stores only its SHA-256. */
export const SESSION_COOKIE = "__Host-laxcal_session";
export const SESSION_SECONDS = 30 * 86_400;

/** Sign-in flow cookie: state, nonce and PKCE verifier for one Google sign-in, 10 minutes. */
export const FLOW_COOKIE = "__Host-laxcal_oauth";
export const FLOW_SECONDS = 600;

const ATTRIBUTES = "Path=/; HttpOnly; Secure; SameSite=Lax";

export function setCookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Max-Age=${maxAge}; ${ATTRIBUTES}`;
}

export function clearCookie(name: string): string {
  return `${name}=; Max-Age=0; ${ATTRIBUTES}`;
}

/** The value of one cookie from a Cookie header, or null. Values are never URL-decoded. */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}
