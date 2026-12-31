// Copyright 1822 LACROSSE LLC
// occurrences and slot_claims as read by the availability engine (PLAN 8.1). Writes belong to the
// claim batch (PLAN 8.2, WP7). Every function takes orgId first (SEC4).
import type { Sql } from "../platform/sql.ts";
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

export const queries = {
  // GET /{org}/{session}: occurrences of one session type with live seat counts.
  seats: `SELECT o.id, o.start_at AS startAt, o.end_at AS endAt, o.capacity,
    (SELECT COUNT(*) FROM bookings b WHERE b.occurrence_id = o.id AND ${live("b")}) AS liveSeats
    FROM occurrences o JOIN session_types st ON st.id = o.session_type_id
    WHERE st.org_id = ? AND o.session_type_id = ? AND o.start_at >= ? AND o.start_at < ?
    ORDER BY o.start_at, o.id`,
  // Cells of the trainer claimed by an occurrence with a live booking (I1, DM5). Deliberately not
  // limited to occurrences of orgId: a trainer's time is shared by every organization they work
  // for, so another organization's claim must still block the cell. Only ids and times are read.
  claims: `SELECT c.cell_start AS cellStart, c.occurrence_id AS occurrenceId,
    o.session_type_id AS sessionTypeId, o.start_at AS startAt
    FROM slot_claims c JOIN occurrences o ON o.id = c.occurrence_id
    WHERE EXISTS (SELECT 1 FROM memberships m WHERE m.org_id = ? AND m.user_id = ?)
      AND c.trainer_id = ? AND c.cell_start >= ? AND c.cell_start < ?
      AND EXISTS (SELECT 1 FROM bookings b WHERE b.occurrence_id = o.id AND ${live("b")})
    ORDER BY c.cell_start`,
} as const;

/** Occurrences of the session type starting in [fromAt, toAt), with live seat counts at `now`. */
export async function listOccurrenceSeats(
  orgId: string,
  sessionTypeId: string,
  fromAt: number,
  toAt: number,
  now: number,
  db: Sql,
): Promise<OccurrenceSeats[]> {
  return (
    await db
      .prepare(queries.seats)
      .bind(now, orgId, sessionTypeId, fromAt, toAt)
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
  db: Sql,
): Promise<LiveClaim[]> {
  return (
    await db
      .prepare(queries.claims)
      .bind(orgId, trainerId, trainerId, fromAt, toAt, now)
      .all<LiveClaim>()
  ).results;
}
