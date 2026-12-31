// Copyright 1822 LACROSSE LLC
// Trainer sessions (SEC2) and the per-session CSRF token (P5).
import { getSessionUser } from "../db/sessions.ts";
import { readCookie, SESSION_COOKIE } from "./cookies.ts";
import { base64url, randomToken, safeEqual, sha256, sha256Hex } from "./crypto.ts";
import { database } from "./database.ts";
import type { Env } from "./env.ts";

export type Session = {
  userId: string;
  /** SHA-256 of the cookie token: the auth_sessions primary key. */
  tokenHash: string;
  /** P5: the CSRF token for this session's forms. */
  csrf: string;
};

/** A new session token (256 random bits) and the hash that D1 stores. */
export async function newSessionToken(): Promise<{ token: string; tokenHash: string }> {
  const token = randomToken(32);
  return { token, tokenHash: await sha256Hex(token) };
}

/**
 * P5: the CSRF token is derived from the session token, so it is bound to the session, needs no
 * storage, and does not reveal the session token (SHA-256 is one-way).
 */
export async function csrfFor(sessionToken: string): Promise<string> {
  return base64url(await sha256(`laxcal-csrf:${sessionToken}`));
}

/** The valid, unexpired session named by the request's cookie, or null. One D1 query at most. */
export async function loadSession(
  env: Env,
  cookieHeader: string | undefined,
  now: number,
): Promise<Session | null> {
  const token = readCookie(cookieHeader, SESSION_COOKIE);
  // Our tokens are 43 base64url characters; anything else is not worth a query.
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const tokenHash = await sha256Hex(token);
  const row = await getSessionUser(tokenHash, now, database(env));
  if (!row) return null;
  return { userId: row.userId, tokenHash, csrf: await csrfFor(token) };
}

/** P5: true when the submitted token matches the session's. Constant-time. */
export async function csrfValid(session: Session, submitted: unknown): Promise<boolean> {
  return typeof submitted === "string" && (await safeEqual(submitted, session.csrf));
}
