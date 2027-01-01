// Copyright 1822 LACROSSE LLC
// locations, session_types. Every function takes orgId first and filters by it (SEC4).
import type { Db } from "../platform/sql.ts";
import { unwrap } from "./handle.ts";

export const UNSCOPED = [] as const;

export type Location = { id: string; name: string; address: string | null };

export type SessionType = {
  id: string;
  trainerId: string;
  slug: string;
  name: string;
  minutes: number;
  priceCents: number;
  currency: string;
  capacity: number;
  locationId: string | null;
  locationName: string | null;
  locationAddress: string | null;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  minNoticeHours: number;
  maxDaysAhead: number;
  active: number;
};

const COLUMNS = `st.id, st.trainer_id AS trainerId, st.slug, st.name, st.minutes,
  st.price_cents AS priceCents, st.currency, st.capacity, st.location_id AS locationId,
  l.name AS locationName, l.address AS locationAddress, st.buffer_before_min AS bufferBeforeMin,
  st.buffer_after_min AS bufferAfterMin, st.min_notice_hours AS minNoticeHours,
  st.max_days_ahead AS maxDaysAhead, st.active`;

// The location join repeats org_id so a session type can never show another organization's place.
const FROM = `FROM session_types st
  LEFT JOIN locations l ON l.id = st.location_id AND l.org_id = st.org_id`;

const queries = {
  locations: `SELECT id, name, address FROM locations WHERE org_id = ?
    ORDER BY name, id LIMIT ? OFFSET ?`,
  location: `SELECT id, name, address FROM locations WHERE org_id = ? AND id = ?`,
  insertLocation: `INSERT INTO locations (id, org_id, name, address, created_at)
    VALUES (?, ?, ?, ?, ?)`,
  active: `SELECT ${COLUMNS} ${FROM} WHERE st.org_id = ? AND st.active = 1 ORDER BY st.name, st.id`,
  all: `SELECT ${COLUMNS} ${FROM} WHERE st.org_id = ? ORDER BY st.active DESC, st.name, st.id
    LIMIT ? OFFSET ?`,
  bySlug: `SELECT ${COLUMNS} ${FROM} WHERE st.org_id = ? AND st.slug = ?`,
  byId: `SELECT ${COLUMNS} ${FROM} WHERE st.org_id = ? AND st.id = ?`,
  insert: `INSERT INTO session_types (id, org_id, trainer_id, slug, name, minutes, price_cents,
    currency, capacity, location_id, buffer_before_min, buffer_after_min, min_notice_hours,
    max_days_ahead, active, created_at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16
    WHERE EXISTS (SELECT 1 FROM memberships m WHERE m.org_id = ?2 AND m.user_id = ?3)
      AND (?10 IS NULL OR EXISTS (SELECT 1 FROM locations l WHERE l.id = ?10 AND l.org_id = ?2))`,
} as const;

export type Page = { limit: number; offset: number };

/** GET /app/sessions: locations of the organization. */
export async function listLocations(orgId: string, page: Page, db: Db): Promise<Location[]> {
  return (
    await unwrap(db).prepare(queries.locations).bind(orgId, page.limit, page.offset).all<Location>()
  ).results;
}

export function getLocation(orgId: string, locationId: string, db: Db): Promise<Location | null> {
  return unwrap(db).prepare(queries.location).bind(orgId, locationId).first<Location>();
}

export async function createLocation(
  orgId: string,
  location: { id: string; name: string; address: string | null; createdAt: number },
  db: Db,
): Promise<void> {
  await unwrap(db)
    .prepare(queries.insertLocation)
    .bind(location.id, orgId, location.name, location.address, location.createdAt)
    .run();
}

/** GET /{org}: active session types by name. */
export async function listActiveSessionTypes(orgId: string, db: Db): Promise<SessionType[]> {
  return (await unwrap(db).prepare(queries.active).bind(orgId).all<SessionType>()).results;
}

/** GET /app/sessions: all session types, active first. */
export async function listSessionTypes(orgId: string, page: Page, db: Db): Promise<SessionType[]> {
  return (
    await unwrap(db).prepare(queries.all).bind(orgId, page.limit, page.offset).all<SessionType>()
  ).results;
}

/** GET /{org}/{session}: one session type by its slug. */
export function getSessionTypeBySlug(
  orgId: string,
  slug: string,
  db: Db,
): Promise<SessionType | null> {
  return unwrap(db).prepare(queries.bySlug).bind(orgId, slug).first<SessionType>();
}

export function getSessionType(orgId: string, id: string, db: Db): Promise<SessionType | null> {
  return unwrap(db).prepare(queries.byId).bind(orgId, id).first<SessionType>();
}

export type NewSessionType = {
  id: string;
  trainerId: string;
  slug: string;
  name: string;
  minutes: number;
  priceCents: number;
  currency: string;
  capacity: number;
  locationId: string | null;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  minNoticeHours: number;
  maxDaysAhead: number;
  active: number;
  createdAt: number;
};

/**
 * Inserts the session type. Returns false and writes nothing when the trainer is not a member of
 * the organization or the location belongs to another one.
 */
export async function createSessionType(
  orgId: string,
  s: NewSessionType,
  db: Db,
): Promise<boolean> {
  const res = await unwrap(db)
    .prepare(queries.insert)
    .bind(
      s.id,
      orgId,
      s.trainerId,
      s.slug,
      s.name,
      s.minutes,
      s.priceCents,
      s.currency,
      s.capacity,
      s.locationId,
      s.bufferBeforeMin,
      s.bufferAfterMin,
      s.minNoticeHours,
      s.maxDaysAhead,
      s.active,
      s.createdAt,
    )
    .run();
  return res.meta.changes === 1;
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = { queries };
