// Copyright 1822 LACROSSE LLC
// P5 for the anonymous booking form. A booker has no session, so the session-bound CSRF token of
// /app cannot be used. Instead GET /{org}/{session}/book issues a signed, expiring token bound to
// the organization, the session type and the chosen start, and the POST accepts only a token it can
// verify. An attacker's page cannot obtain one (the Worker secret FORM_TOKEN_KEY signs it), and a
// token cannot be reused for another organization, session type or time. Needs no cookie, so it
// works for bookers who block cookies and with JavaScript off.
import { base64url, hmacSha256, safeEqual } from "./crypto.ts";

/** A token is accepted for one hour after the form was served. */
export const FORM_TOKEN_SECONDS = 3600;
/** Clock skew tolerated for a token issued "in the future" by another Worker instance. */
const SKEW_SECONDS = 60;

export type FormBinding = { orgId: string; sessionTypeId: string; startAt: number };

async function mac(key: string, b: FormBinding, issuedAt: number): Promise<string> {
  const message = `laxcal-book:${b.orgId}:${b.sessionTypeId}:${b.startAt}:${issuedAt}`;
  return base64url(await hmacSha256(key, message));
}

/** `<issuedAt>.<HMAC-SHA256 base64url>`. */
export async function issueFormToken(key: string, b: FormBinding, now: number): Promise<string> {
  return `${now}.${await mac(key, b, now)}`;
}

/** True when `token` was issued by issueFormToken for exactly `b` in the last hour. */
export async function checkFormToken(
  key: string,
  token: unknown,
  b: FormBinding,
  now: number,
): Promise<boolean> {
  if (typeof token !== "string") return false;
  const m = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!m) return false;
  const issuedAt = Number(m[1]);
  if (issuedAt > now + SKEW_SECONDS || now - issuedAt > FORM_TOKEN_SECONDS) return false;
  return safeEqual(m[2] ?? "", await mac(key, b, issuedAt));
}

/**
 * Defence in depth beside the token: a browser marks a cross-site form post with `Origin` (and
 * `Sec-Fetch-Site`). When either says the post came from another site, it is refused. Both are
 * absent in some privacy setups and in non-browser clients; then the token alone decides.
 */
export function crossSite(
  header: (name: string) => string | undefined,
  requestUrl: string,
): boolean {
  if (header("Sec-Fetch-Site") === "cross-site") return true;
  const origin = header("Origin");
  if (!origin) return false;
  return origin !== new URL(requestUrl).origin;
}
