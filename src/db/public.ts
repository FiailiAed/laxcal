// Copyright 1822 LACROSSE LLC
// Reads for the public booking pages (PLAN 9.1, WP7). The organization is resolved from the slug
// in the URL first (organizations.getOrgBySlug); every function here then takes its orgId first
// and filters by it (SEC4). A trainer's hours, busy time and claims belong to the trainer, not the
// organization, so those statements require the trainer to be a member of orgId instead.
import type { Db } from "../platform/sql.ts";
import { unwrap } from "./handle.ts";
import { live } from "./live.ts";
import { ORG_COLUMNS, type Organization } from "./organizations.ts";
import { SESSION_TYPE_COLUMNS, type SessionType } from "./session-types.ts";

export const UNSCOPED = [
  // public: the slugs in the URL are how a booker names the organization and the session type.
  // Each statement resolves the organization by slug inside SQL and filters by it.
  "loadOrgPage",
  "loadBookerPage",
] as const;

/** GET /{org} lists this many session types per page (C9). */
export const ORG_PAGE_SIZE = 20;

export type BookableType = {
  slug: string;
  name: string;
  minutes: number;
  priceCents: number;
  currency: string;
  locationName: string | null;
};

export type EngineRule = {
  weekday: number;
  startLocal: string;
  endLocal: string;
  tz: string;
  validFrom: string | null;
  validTo: string | null;
};

export type EngineOverride = {
  localDate: string;
  startLocal: string;
  endLocal: string;
  kind: "open" | "closed";
};

export type SeatRow = {
  startAt: number;
  endAt: number;
  capacity: number;
  liveSeats: number;
};

export type ClaimRow = {
  cellStart: number;
  occurrenceId: string;
  sessionTypeId: string;
  startAt: number;
};

export type CalendarRow = { status: "ok" | "needs_reconnect"; lastSyncAt: number | null };

export type EngineRows = {
  rules: EngineRule[];
  overrides: EngineOverride[];
  busy: { startAt: number; endAt: number }[];
  /** Occurrences of the session type, with live seats (DM5). */
  seats: SeatRow[];
  /** Cells of the trainer held by occurrences with a live booking, from slot_claims (I1). */
  claims: ClaimRow[];
  /** The trainer's calendar connection, best first, or null (PLAN 8.2 step 2). */
  calendar: CalendarRow | null;
};

// ?1 orgId, ?2 trainer: the trainer must be a member of the organization.
const MEMBER = "EXISTS (SELECT 1 FROM memberships m WHERE m.org_id = ?1 AND m.user_id = ?2)";

// One-batch pages (C3, WP7 perf): the organization and session type are resolved from the URL's
// slugs inside each statement. ?1 is the organization slug, ?2 the session type slug.
const ORG_ID = "(SELECT o.id FROM organizations o WHERE o.slug = ?1)";
const TYPE_ID = `(SELECT st.id FROM session_types st WHERE st.org_id = ${ORG_ID}
  AND st.slug = ?2 AND st.active = 1)`;
const TRAINER = `(SELECT st.trainer_id FROM session_types st WHERE st.org_id = ${ORG_ID}
  AND st.slug = ?2 AND st.active = 1)`;
// The trainer must still be a member of the organization.
const MEMBER_BY_SLUG = `EXISTS (SELECT 1 FROM memberships m
  WHERE m.org_id = ${ORG_ID} AND m.user_id = ${TRAINER})`;

const slugQueries = {
  org: `SELECT ${ORG_COLUMNS} FROM organizations WHERE slug = ?1`,
  // One extra row tells the pager there is a next page, without a count query (C3).
  types: `SELECT st.slug, st.name, st.minutes, st.price_cents AS priceCents, st.currency,
    l.name AS locationName
    FROM session_types st LEFT JOIN locations l ON l.id = st.location_id AND l.org_id = st.org_id
    WHERE st.org_id = ${ORG_ID} AND st.active = 1
    ORDER BY st.name, st.id LIMIT ?2 OFFSET ?3`,
  sessionType: `SELECT ${SESSION_TYPE_COLUMNS} FROM session_types st
    LEFT JOIN locations l ON l.id = st.location_id AND l.org_id = st.org_id
    WHERE st.org_id = ${ORG_ID} AND st.slug = ?2 AND st.active = 1`,
  rules: `SELECT r.weekday, r.start_local AS startLocal, r.end_local AS endLocal, r.tz,
    r.valid_from AS validFrom, r.valid_to AS validTo
    FROM availability_rules r
    WHERE r.trainer_id = ${TRAINER} AND ${MEMBER_BY_SLUG}
      AND (r.valid_to IS NULL OR r.valid_to >= ?3)
    ORDER BY r.weekday, r.start_local, r.id`,
  overrides: `SELECT o.local_date AS localDate, o.start_local AS startLocal,
    o.end_local AS endLocal, o.kind
    FROM availability_overrides o
    WHERE o.trainer_id = ${TRAINER} AND ${MEMBER_BY_SLUG}
      AND o.local_date >= ?3 AND o.local_date <= ?4
    ORDER BY o.local_date, o.start_local, o.id`,
  busy: `SELECT b.start_at AS startAt, b.end_at AS endAt
    FROM calendar_connections cc
    JOIN calendars c ON c.connection_id = cc.id AND c.checks_conflicts = 1
    JOIN busy_blocks b ON b.calendar_id = c.id
    WHERE cc.user_id = ${TRAINER} AND ${MEMBER_BY_SLUG} AND b.end_at > ?3 AND b.start_at < ?4
    ORDER BY b.start_at, b.end_at`,
  seats: `SELECT o.start_at AS startAt, o.end_at AS endAt, o.capacity,
    (SELECT COUNT(*) FROM bookings b WHERE b.occurrence_id = o.id AND ${live("b", 5)}) AS liveSeats
    FROM occurrences o
    WHERE o.session_type_id = ${TYPE_ID} AND o.start_at >= ?3 AND o.start_at < ?4
    ORDER BY o.start_at, o.id`,
  // Not limited to the organization's occurrences: the trainer's time is shared by every
  // organization they work for (see claims below).
  claims: `SELECT c.cell_start AS cellStart, c.occurrence_id AS occurrenceId,
    o.session_type_id AS sessionTypeId, o.start_at AS startAt
    FROM slot_claims c JOIN occurrences o ON o.id = c.occurrence_id
    WHERE c.trainer_id = ${TRAINER} AND ${MEMBER_BY_SLUG}
      AND c.cell_start >= ?3 AND c.cell_start < ?4
      AND EXISTS (SELECT 1 FROM bookings b WHERE b.occurrence_id = o.id AND ${live("b", 5)})
    ORDER BY c.cell_start`,
  calendar: `SELECT cc.status, cc.last_sync_at AS lastSyncAt FROM calendar_connections cc
    WHERE cc.user_id = ${TRAINER} AND ${MEMBER_BY_SLUG}
    ORDER BY cc.status = 'ok' DESC, cc.last_sync_at DESC LIMIT 1`,
} as const;

const queries = {
  // One extra row tells the pager there is a next page, without a count query (C3).
  types: `SELECT st.slug, st.name, st.minutes, st.price_cents AS priceCents, st.currency,
    l.name AS locationName
    FROM session_types st LEFT JOIN locations l ON l.id = st.location_id AND l.org_id = st.org_id
    WHERE st.org_id = ?1 AND st.active = 1
    ORDER BY st.name, st.id LIMIT ?2 OFFSET ?3`,
  rules: `SELECT r.weekday, r.start_local AS startLocal, r.end_local AS endLocal, r.tz,
    r.valid_from AS validFrom, r.valid_to AS validTo
    FROM availability_rules r
    WHERE ${MEMBER} AND r.trainer_id = ?2 AND (r.valid_to IS NULL OR r.valid_to >= ?3)
    ORDER BY r.weekday, r.start_local, r.id`,
  overrides: `SELECT o.local_date AS localDate, o.start_local AS startLocal,
    o.end_local AS endLocal, o.kind
    FROM availability_overrides o
    WHERE ${MEMBER} AND o.trainer_id = ?2 AND o.local_date >= ?3 AND o.local_date <= ?4
    ORDER BY o.local_date, o.start_local, o.id`,
  busy: `SELECT b.start_at AS startAt, b.end_at AS endAt
    FROM calendar_connections cc
    JOIN calendars c ON c.connection_id = cc.id AND c.checks_conflicts = 1
    JOIN busy_blocks b ON b.calendar_id = c.id
    WHERE ${MEMBER} AND cc.user_id = ?2 AND b.end_at > ?3 AND b.start_at < ?4
    ORDER BY b.start_at, b.end_at`,
  // The session type must belong to orgId (?1) and be the trainer's (?2).
  seats: `SELECT o.start_at AS startAt, o.end_at AS endAt, o.capacity,
    (SELECT COUNT(*) FROM bookings b WHERE b.occurrence_id = o.id AND ${live("b", 6)}) AS liveSeats
    FROM occurrences o JOIN session_types st ON st.id = o.session_type_id
    WHERE st.org_id = ?1 AND st.trainer_id = ?2 AND o.session_type_id = ?3
      AND o.start_at >= ?4 AND o.start_at < ?5
    ORDER BY o.start_at, o.id`,
  // Not limited to occurrences of orgId: the trainer's time is shared by every organization they
  // work for, so another organization's claim still blocks the cell. Only ids and times are read.
  claims: `SELECT c.cell_start AS cellStart, c.occurrence_id AS occurrenceId,
    o.session_type_id AS sessionTypeId, o.start_at AS startAt
    FROM slot_claims c JOIN occurrences o ON o.id = c.occurrence_id
    WHERE ${MEMBER} AND c.trainer_id = ?2 AND c.cell_start >= ?3 AND c.cell_start < ?4
      AND EXISTS (SELECT 1 FROM bookings b WHERE b.occurrence_id = o.id AND ${live("b", 5)})
    ORDER BY c.cell_start`,
  calendar: `SELECT cc.status, cc.last_sync_at AS lastSyncAt FROM calendar_connections cc
    WHERE ${MEMBER} AND cc.user_id = ?2
    ORDER BY cc.status = 'ok' DESC, cc.last_sync_at DESC LIMIT 1`,
} as const;

/** GET /{org}?page=: active session types by name, ORG_PAGE_SIZE per page. `page` starts at 1. */
export async function listBookableTypes(
  orgId: string,
  page: number,
  db: Db,
): Promise<{ rows: BookableType[]; hasNext: boolean }> {
  const { results } = await unwrap(db)
    .prepare(queries.types)
    .bind(orgId, ORG_PAGE_SIZE + 1, (page - 1) * ORG_PAGE_SIZE)
    .all<BookableType>();
  return { rows: results.slice(0, ORG_PAGE_SIZE), hasNext: results.length > ORG_PAGE_SIZE };
}

export type EngineQuery = {
  trainerId: string;
  sessionTypeId: string;
  /** Instants [fromAt, toAt): starts, busy time and claims that can matter. */
  fromAt: number;
  toAt: number;
  /** Local dates [fromDate, toDate] for overrides, and the first day a rule must still run. */
  fromDate: string;
  toDate: string;
  now: number;
};

/**
 * Everything the availability engine needs for one session type, in one D1 round trip (one
 * batch, C3): rules, overrides, busy time, the type's occurrences with live seats, the trainer's
 * live claims, and the trainer's calendar connection for step 2 of the claim.
 */
export async function loadEngineRows(orgId: string, q: EngineQuery, db: Db): Promise<EngineRows> {
  const sql = unwrap(db);
  const [rules, overrides, busy, seats, claims, calendar] = await sql.batch([
    sql.prepare(queries.rules).bind(orgId, q.trainerId, q.fromDate),
    sql.prepare(queries.overrides).bind(orgId, q.trainerId, q.fromDate, q.toDate),
    sql.prepare(queries.busy).bind(orgId, q.trainerId, q.fromAt, q.toAt),
    sql.prepare(queries.seats).bind(orgId, q.trainerId, q.sessionTypeId, q.fromAt, q.toAt, q.now),
    sql.prepare(queries.claims).bind(orgId, q.trainerId, q.fromAt, q.toAt, q.now),
    sql.prepare(queries.calendar).bind(orgId, q.trainerId),
  ]);
  const rows = <T>(r: { results?: unknown[] } | undefined) => (r?.results ?? []) as T[];
  return {
    rules: rows<EngineRule>(rules),
    overrides: rows<EngineOverride>(overrides),
    busy: rows<{ startAt: number; endAt: number }>(busy),
    seats: rows<SeatRow>(seats),
    claims: rows<ClaimRow>(claims),
    calendar: rows<CalendarRow>(calendar)[0] ?? null,
  };
}

const rowsOf = <T>(r: { results?: unknown[] } | undefined) => (r?.results ?? []) as T[];

/**
 * GET /{org}?page= in one D1 round trip: the organization named by the slug, and its active
 * session types, ORG_PAGE_SIZE per page. `org` is null for an unknown slug.
 */
export async function loadOrgPage(
  orgSlug: string,
  page: number,
  db: Db,
): Promise<{ org: Organization | null; rows: BookableType[]; hasNext: boolean }> {
  const sql = unwrap(db);
  const [org, types] = await sql.batch([
    sql.prepare(slugQueries.org).bind(orgSlug),
    sql.prepare(slugQueries.types).bind(orgSlug, ORG_PAGE_SIZE + 1, (page - 1) * ORG_PAGE_SIZE),
  ]);
  const rows = rowsOf<BookableType>(types);
  return {
    org: rowsOf<Organization>(org)[0] ?? null,
    rows: rows.slice(0, ORG_PAGE_SIZE),
    hasNext: rows.length > ORG_PAGE_SIZE,
  };
}

export type BookerRange = {
  /** Instants [fromAt, toAt), and local dates [fromDate, toDate], as for loadEngineRows. */
  fromAt: number;
  toAt: number;
  fromDate: string;
  toDate: string;
  now: number;
};

/**
 * GET /{org}/{session}(/book) in one D1 round trip: the organization, its active session type
 * named by the slug, and everything the availability engine needs (as loadEngineRows). `org` or
 * `sessionType` is null when a slug names nothing; then the engine rows are empty.
 */
export async function loadBookerPage(
  orgSlug: string,
  typeSlug: string,
  q: BookerRange,
  db: Db,
): Promise<{ org: Organization | null; sessionType: SessionType | null; rows: EngineRows }> {
  const sql = unwrap(db);
  const s = (query: string, ...more: (string | number)[]) =>
    sql.prepare(query).bind(orgSlug, typeSlug, ...more);
  const [org, st, rules, overrides, busy, seats, claims, calendar] = await sql.batch([
    sql.prepare(slugQueries.org).bind(orgSlug),
    s(slugQueries.sessionType),
    s(slugQueries.rules, q.fromDate),
    s(slugQueries.overrides, q.fromDate, q.toDate),
    s(slugQueries.busy, q.fromAt, q.toAt),
    s(slugQueries.seats, q.fromAt, q.toAt, q.now),
    s(slugQueries.claims, q.fromAt, q.toAt, q.now),
    s(slugQueries.calendar),
  ]);
  return {
    org: rowsOf<Organization>(org)[0] ?? null,
    sessionType: rowsOf<SessionType>(st)[0] ?? null,
    rows: {
      rules: rowsOf<EngineRule>(rules),
      overrides: rowsOf<EngineOverride>(overrides),
      busy: rowsOf<{ startAt: number; endAt: number }>(busy),
      seats: rowsOf<SeatRow>(seats),
      claims: rowsOf<ClaimRow>(claims),
      calendar: rowsOf<CalendarRow>(calendar)[0] ?? null,
    },
  };
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = {
  queries: {
    ...queries,
    ...Object.fromEntries(Object.entries(slugQueries).map(([k, v]) => [`bySlug.${k}`, v])),
  },
};
