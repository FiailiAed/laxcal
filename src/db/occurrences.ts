// Copyright 1822 LACROSSE LLC
// occurrences and slot_claims as read by the availability engine (PLAN 8.1). Writes belong to the
// claim batch (PLAN 8.2, WP7). Every function takes orgId first (SEC4).
import type { Db } from "../platform/sql.ts";
import { unwrap } from "./handle.ts";
import { live } from "./live.ts";

export const UNSCOPED = [] as const;

export type OccurrenceSeats = {
  id: string;
  startAt: number;
  endAt: number;
  capacity: number;
  /** Live bookings (DM5) at `now`. */
  liveSeats: number;
};

export type LiveClaim = {
  cellStart: number;
  occurrenceId: string;
  sessionTypeId: string;
  startAt: number;
};

const queries = {
  // GET /{org}/{session}: occurrences of one session type with live seat counts.
  seats: `SELECT o.id, o.start_at AS startAt, o.end_at AS endAt, o.capacity,
    (SELECT COUNT(*) FROM bookings b WHERE b.occurrence_id = o.id AND ${live("b", 5)}) AS liveSeats
    FROM occurrences o JOIN session_types st ON st.id = o.session_type_id
    WHERE st.org_id = ?1 AND o.session_type_id = ?2 AND o.start_at >= ?3 AND o.start_at < ?4
    ORDER BY o.start_at, o.id`,
  // Cells of the trainer claimed by an occurrence with a live booking (I1, DM5). Deliberately not
  // limited to occurrences of orgId: a trainer's time is shared by every organization they work
  // for, so another organization's claim must still block the cell. Only ids and times are read.
  claims: `SELECT c.cell_start AS cellStart, c.occurrence_id AS occurrenceId,
    o.session_type_id AS sessionTypeId, o.start_at AS startAt
    FROM slot_claims c JOIN occurrences o ON o.id = c.occurrence_id
    WHERE EXISTS (SELECT 1 FROM memberships m WHERE m.org_id = ?1 AND m.user_id = ?2)
      AND c.trainer_id = ?2 AND c.cell_start >= ?3 AND c.cell_start < ?4
      AND EXISTS (SELECT 1 FROM bookings b WHERE b.occurrence_id = o.id AND ${live("b", 5)})
    ORDER BY c.cell_start`,
} as const;

/** Occurrences of the session type starting in [fromAt, toAt), with live seat counts at `now`. */
export async function listOccurrenceSeats(
  orgId: string,
  sessionTypeId: string,
  fromAt: number,
  toAt: number,
  now: number,
  db: Db,
): Promise<OccurrenceSeats[]> {
  return (
    await unwrap(db)
      .prepare(queries.seats)
      .bind(orgId, sessionTypeId, fromAt, toAt, now)
      .all<OccurrenceSeats>()
  ).results;
}

/** Live claims on the trainer's cells in [fromAt, toAt) at `now`. */
export async function listLiveClaims(
  orgId: string,
  trainerId: string,
  fromAt: number,
  toAt: number,
  now: number,
  db: Db,
): Promise<LiveClaim[]> {
  return (
    await unwrap(db)
      .prepare(queries.claims)
      .bind(orgId, trainerId, fromAt, toAt, now)
      .all<LiveClaim>()
  ).results;
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = { queries };
