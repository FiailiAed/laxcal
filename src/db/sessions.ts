// Copyright 1822 LACROSSE LLC
// auth_sessions (SEC2): only the SHA-256 of a session token is ever stored or looked up.
import type { Db } from "../platform/sql.ts";
import { unwrap } from "./handle.ts";

export const UNSCOPED = [
  "createSession", // sign-in: a session belongs to a user, not to an organization
  "getSessionUser", // every /app request: the session is resolved before any organization
  "deleteSession", // sign-out: deletes the caller's own session row by its token hash
] as const;

export type SessionUser = { userId: string; expiresAt: number };

const queries = {
  insert: `INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?1, ?2, ?3, ?4)`,
  byHash: `SELECT user_id AS userId, expires_at AS expiresAt FROM auth_sessions
    WHERE token_hash = ?1 AND expires_at > ?2`,
  delete: `DELETE FROM auth_sessions WHERE token_hash = ?1`,
} as const;

export async function createSession(
  session: { tokenHash: string; userId: string; expiresAt: number; createdAt: number },
  db: Db,
): Promise<void> {
  await unwrap(db)
    .prepare(queries.insert)
    .bind(session.tokenHash, session.userId, session.expiresAt, session.createdAt)
    .run();
}

/** The user of an unexpired session, or null. An expired row counts as no session. */
export function getSessionUser(
  tokenHash: string,
  now: number,
  db: Db,
): Promise<SessionUser | null> {
  return unwrap(db).prepare(queries.byHash).bind(tokenHash, now).first<SessionUser>();
}

export async function deleteSession(tokenHash: string, db: Db): Promise<void> {
  await unwrap(db).prepare(queries.delete).bind(tokenHash).run();
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = { queries };
