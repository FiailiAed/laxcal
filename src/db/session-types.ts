// Copyright 1822 LACROSSE LLC
// locations, session_types. Every function takes orgId first and filters by it (SEC4).
import { MAX_LOCATIONS } from "../domain/session-setup.ts";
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

/** The SessionType select list (alias st, locations l); src/db/public.ts reuses it. */
export const SESSION_TYPE_COLUMNS = `st.id, st.trainer_id AS trainerId, st.slug, st.name, st.minutes,
  st.price_cents AS priceCents, st.currency, st.capacity, st.location_id AS locationId,
  l.name AS locationName, l.address AS locationAddress, st.buffer_before_min AS bufferBeforeMin,
  st.buffer_after_min AS bufferAfterMin, st.min_notice_hours AS minNoticeHours,
  st.max_days_ahead AS maxDaysAhead, st.active`;

// The location join repeats org_id so a session type can never show another organization's place.
const FROM = `FROM session_types st
  LEFT JOIN locations l ON l.id = st.location_id AND l.org_id = st.org_id`;

const CHARGES = `EXISTS (SELECT 1 FROM organizations o
  WHERE o.id = ?1 AND o.stripe_charges_enabled = 1)`;

const queries = {
  locations: `SELECT id, name, address FROM locations WHERE org_id = ?
    ORDER BY name, id LIMIT ? OFFSET ?`,
  location: `SELECT id, name, address FROM locations WHERE org_id = ? AND id = ?`,
  insertLocation: `INSERT INTO locations (id, org_id, name, address, created_at)
    SELECT ?1, ?2, ?3, ?4, ?5
    WHERE (SELECT COUNT(*) FROM locations WHERE org_id = ?2) < ?6`,
  updateLocation: `UPDATE locations SET name = ?3, address = ?4 WHERE org_id = ?1 AND id = ?2`,
  // The NOT EXISTS makes "in use" part of the delete itself; the foreign key (RESTRICT) backs it.
  deleteLocation: `DELETE FROM locations WHERE org_id = ?1 AND id = ?2
    AND NOT EXISTS (SELECT 1 FROM session_types st WHERE st.location_id = ?2)`,
  locationUsers: `SELECT name FROM session_types WHERE org_id = ? AND location_id = ?
    ORDER BY name, id LIMIT 5`,
  active: `SELECT ${SESSION_TYPE_COLUMNS} ${FROM} WHERE st.org_id = ? AND st.active = 1 ORDER BY st.name, st.id`,
  all: `SELECT ${SESSION_TYPE_COLUMNS} ${FROM} WHERE st.org_id = ? ORDER BY st.active DESC, st.name, st.id
    LIMIT ? OFFSET ?`,
  bySlug: `SELECT ${SESSION_TYPE_COLUMNS} ${FROM} WHERE st.org_id = ? AND st.slug = ?`,
  byId: `SELECT ${SESSION_TYPE_COLUMNS} ${FROM} WHERE st.org_id = ? AND st.id = ?`,
  mine: `SELECT ${SESSION_TYPE_COLUMNS} ${FROM} WHERE st.org_id = ?1 AND st.trainer_id = ?2
    ORDER BY st.active DESC, st.name, st.id LIMIT ?3 OFFSET ?4`,
  mineById: `SELECT ${SESSION_TYPE_COLUMNS} ${FROM} WHERE st.org_id = ?1 AND st.trainer_id = ?2 AND st.id = ?3`,
  update: `UPDATE session_types SET slug = ?4, name = ?5, minutes = ?6, price_cents = ?7,
    capacity = ?8, location_id = ?9, buffer_before_min = ?10, buffer_after_min = ?11,
    min_notice_hours = ?12, max_days_ahead = ?13,
    active = CASE WHEN ?7 = 0 OR ${CHARGES} THEN active ELSE 0 END
    WHERE org_id = ?1 AND trainer_id = ?2 AND id = ?3
      AND (?9 IS NULL OR EXISTS (SELECT 1 FROM locations l WHERE l.id = ?9 AND l.org_id = ?1))`,
  // AC-5.2 in SQL, so no race can activate a paid type while charges are off.
  setActive: `UPDATE session_types SET active = ?4
    WHERE org_id = ?1 AND trainer_id = ?2 AND id = ?3
      AND (?4 = 0 OR price_cents = 0 OR ${CHARGES})`,
  insert: `INSERT INTO session_types (id, org_id, trainer_id, slug, name, minutes, price_cents,
    currency, capacity, location_id, buffer_before_min, buffer_after_min, min_notice_hours,
    max_days_ahead, active, created_at)
    SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14,
      CASE WHEN ?7 = 0 OR EXISTS
        (SELECT 1 FROM organizations o WHERE o.id = ?2 AND o.stripe_charges_enabled = 1)
        THEN ?15 ELSE 0 END, ?16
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

/** Returns false and writes nothing when the organization already has `max` locations. */
export async function createLocation(
  orgId: string,
  location: { id: string; name: string; address: string | null; createdAt: number },
  db: Db,
  max: number = MAX_LOCATIONS,
): Promise<boolean> {
  const res = await unwrap(db)
    .prepare(queries.insertLocation)
    .bind(location.id, orgId, location.name, location.address, location.createdAt, max)
    .run();
  return res.meta.changes === 1;
}

/** Returns false when the organization has no such location. */
export async function updateLocation(
  orgId: string,
  locationId: string,
  v: { name: string; address: string | null },
  db: Db,
): Promise<boolean> {
  const res = await unwrap(db)
    .prepare(queries.updateLocation)
    .bind(orgId, locationId, v.name, v.address)
    .run();
  return res.meta.changes === 1;
}

/** Returns false and deletes nothing when the location is missing, foreign or in use. */
export async function deleteLocation(orgId: string, locationId: string, db: Db): Promise<boolean> {
  const res = await unwrap(db).prepare(queries.deleteLocation).bind(orgId, locationId).run();
  return res.meta.changes === 1;
}

/** Names of up to 5 session types of the organization that use the location. */
export async function listLocationUsers(
  orgId: string,
  locationId: string,
  db: Db,
): Promise<string[]> {
  const { results } = await unwrap(db)
    .prepare(queries.locationUsers)
    .bind(orgId, locationId)
    .all<{ name: string }>();
  return results.map((r) => r.name);
}

/**
 * GET /app/sessions: one page of the trainer's session types and all locations (at most
 * MAX_LOCATIONS), in one round trip (C3).
 */
export async function getSessionsPage(
  orgId: string,
  trainerId: string,
  page: Page,
  db: Db,
): Promise<{ sessionTypes: SessionType[]; locations: Location[] }> {
  const sql = unwrap(db);
  const [types, locations] = await sql.batch([
    sql.prepare(queries.mine).bind(orgId, trainerId, page.limit, page.offset),
    sql.prepare(queries.locations).bind(orgId, MAX_LOCATIONS, 0),
  ]);
  return {
    sessionTypes: (types?.results ?? []) as SessionType[],
    locations: (locations?.results ?? []) as Location[],
  };
}

/** The trainer's own session type, or null, with the locations its form offers. One round trip. */
export async function getSessionTypeForEdit(
  orgId: string,
  trainerId: string,
  id: string,
  db: Db,
): Promise<{ sessionType: SessionType | null; locations: Location[] }> {
  const sql = unwrap(db);
  const [type, locations] = await sql.batch([
    sql.prepare(queries.mineById).bind(orgId, trainerId, id),
    sql.prepare(queries.locations).bind(orgId, MAX_LOCATIONS, 0),
  ]);
  return {
    sessionType: ((type?.results ?? []) as SessionType[])[0] ?? null,
    locations: (locations?.results ?? []) as Location[],
  };
}

export type SessionTypeChange = Omit<
  NewSessionType,
  "id" | "trainerId" | "currency" | "active" | "createdAt"
>;

/**
 * Saves the trainer's own session type. A paid type stays active only while charges are on
 * (AC-5.2). Returns false and writes nothing when it is not theirs or the location is foreign.
 * A taken slug throws (the UNIQUE constraint).
 */
export async function updateSessionType(
  orgId: string,
  trainerId: string,
  id: string,
  s: SessionTypeChange,
  db: Db,
): Promise<boolean> {
  const res = await unwrap(db)
    .prepare(queries.update)
    .bind(
      orgId,
      trainerId,
      id,
      s.slug,
      s.name,
      s.minutes,
      s.priceCents,
      s.capacity,
      s.locationId,
      s.bufferBeforeMin,
      s.bufferAfterMin,
      s.minNoticeHours,
      s.maxDaysAhead,
    )
    .run();
  return res.meta.changes === 1;
}

/** Returns false when it is not the trainer's, or activation is blocked by AC-5.2. */
export async function setSessionTypeActive(
  orgId: string,
  trainerId: string,
  id: string,
  active: 0 | 1,
  db: Db,
): Promise<boolean> {
  const res = await unwrap(db).prepare(queries.setActive).bind(orgId, trainerId, id, active).run();
  return res.meta.changes === 1;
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
