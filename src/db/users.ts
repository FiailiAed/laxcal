// Copyright 1822 LACROSSE LLC
// users, memberships. Trainer-facing functions take orgId first (SEC4).
import type { Sql } from "../platform/sql.ts";

export const UNSCOPED = [
  "getUserByGoogleSub", // sign-in: the user is found before any organization is chosen
  "createUser", // sign-in: a user exists before any organization
  "listMembershipsForUser", // sign-in: lists the organizations a user may act for
] as const;

export type Role = "owner" | "trainer";

export type User = { id: string; googleSub: string; email: string; name: string | null };

export type Member = { userId: string; email: string; name: string | null; role: Role };

export type UserMembership = { orgId: string; slug: string; name: string; role: Role };

const queries = {
  userBySub: `SELECT id, google_sub AS googleSub, email, name FROM users WHERE google_sub = ?`,
  insertUser: `INSERT INTO users (id, google_sub, email, name, created_at) VALUES (?, ?, ?, ?, ?)`,
  membershipsForUser: `SELECT m.org_id AS orgId, o.slug, o.name, m.role
    FROM memberships m JOIN organizations o ON o.id = m.org_id
    WHERE m.user_id = ? ORDER BY o.name, o.id`,
  membership: `SELECT role FROM memberships WHERE org_id = ? AND user_id = ?`,
  members: `SELECT u.id AS userId, u.email, u.name, m.role
    FROM memberships m JOIN users u ON u.id = m.user_id
    WHERE m.org_id = ? ORDER BY u.name, u.id LIMIT ? OFFSET ?`,
  insertMembership: `INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)`,
} as const;

export function getUserByGoogleSub(googleSub: string, db: Sql): Promise<User | null> {
  return db.prepare(queries.userBySub).bind(googleSub).first<User>();
}

export async function createUser(
  user: { id: string; googleSub: string; email: string; name: string | null; createdAt: number },
  db: Sql,
): Promise<void> {
  await db
    .prepare(queries.insertUser)
    .bind(user.id, user.googleSub, user.email, user.name, user.createdAt)
    .run();
}

export async function listMembershipsForUser(userId: string, db: Sql): Promise<UserMembership[]> {
  return (await db.prepare(queries.membershipsForUser).bind(userId).all<UserMembership>()).results;
}

/** The user's role in the organization, or null when not a member. */
export async function getRole(orgId: string, userId: string, db: Sql): Promise<Role | null> {
  const row = await db.prepare(queries.membership).bind(orgId, userId).first<{ role: Role }>();
  return row?.role ?? null;
}

/** GET /app/settings: members of the organization, 20 per page by default. */
export async function listMembers(
  orgId: string,
  page: { limit: number; offset: number },
  db: Sql,
): Promise<Member[]> {
  return (await db.prepare(queries.members).bind(orgId, page.limit, page.offset).all<Member>())
    .results;
}

export async function addMembership(
  orgId: string,
  userId: string,
  role: Role,
  createdAt: number,
  db: Sql,
): Promise<void> {
  await db.prepare(queries.insertMembership).bind(orgId, userId, role, createdAt).run();
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = { queries };
