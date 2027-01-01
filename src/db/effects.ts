// Copyright 1822 LACROSSE LLC
// booking_effects: the S2 ledger (PLAN 8.3) behind src/domain/effects.ts. One row per booking ID
// plus effect name. The rows are written as 'pending' by the state change itself (src/db/claims.ts
// confirmHold); these functions run them. Every function takes orgId first and touches only that
// organization's bookings (SEC4).
import type { Effect } from "../domain/booking-states.ts";
import type { OwedEffect } from "../domain/effects.ts";
import type { Db } from "../platform/sql.ts";
import { unwrap } from "./handle.ts";

export const UNSCOPED = [] as const;

/** A 'running' row older than this is taken to be from a run that died, and may be taken over. */
export const STALE_RUN_SECONDS = 300;

const ORG = "EXISTS (SELECT 1 FROM bookings b WHERE b.id = ?2 AND b.org_id = ?1)";

const queries = {
  owed: `SELECT e.effect AS name, e.effect_json AS effectJson FROM booking_effects e
    WHERE e.booking_id = ?2 AND e.status <> 'done' AND ${ORG} ORDER BY e.seq`,
  // ?4 now, ?5 the stale cutoff.
  claim: `UPDATE booking_effects SET status = 'running', started_at = ?4
    WHERE booking_id = ?2 AND effect = ?3 AND ${ORG}
      AND (status = 'pending' OR (status = 'running' AND started_at < ?5))`,
  done: `UPDATE booking_effects SET status = 'done', done_at = ?4
    WHERE booking_id = ?2 AND effect = ?3 AND status = 'running' AND ${ORG}`,
  release: `UPDATE booking_effects SET status = 'pending', started_at = NULL
    WHERE booking_id = ?2 AND effect = ?3 AND status = 'running' AND ${ORG}`,
  list: `SELECT e.effect, e.status FROM booking_effects e
    WHERE e.booking_id = ?2 AND ${ORG} ORDER BY e.seq`,
  // The retry path: bookings of orgId with an effect pending, or running but stale.
  owing: `SELECT DISTINCT e.booking_id AS bookingId FROM booking_effects e
    JOIN bookings b ON b.id = e.booking_id AND b.org_id = ?1
    WHERE e.status = 'pending' OR (e.status = 'running' AND e.started_at < ?2)
    ORDER BY e.booking_id LIMIT ?3`,
} as const;

/** The booking's effects that are not done, in the order they were owed. */
export async function listOwedEffects(
  orgId: string,
  bookingId: string,
  db: Db,
): Promise<OwedEffect[]> {
  const { results } = await unwrap(db)
    .prepare(queries.owed)
    .bind(orgId, bookingId)
    .all<{ name: string; effectJson: string }>();
  return results.map((r) => ({ name: r.name, effect: JSON.parse(r.effectJson) as Effect }));
}

/** True when this caller now runs the effect: it was pending, or running but stale. */
export async function claimEffect(
  orgId: string,
  bookingId: string,
  name: string,
  now: number,
  db: Db,
): Promise<boolean> {
  const res = await unwrap(db)
    .prepare(queries.claim)
    .bind(orgId, bookingId, name, now, now - STALE_RUN_SECONDS)
    .run();
  return res.meta.changes === 1;
}

export async function finishEffect(
  orgId: string,
  bookingId: string,
  name: string,
  now: number,
  db: Db,
): Promise<void> {
  await unwrap(db).prepare(queries.done).bind(orgId, bookingId, name, now).run();
}

export async function releaseEffect(
  orgId: string,
  bookingId: string,
  name: string,
  db: Db,
): Promise<void> {
  await unwrap(db).prepare(queries.release).bind(orgId, bookingId, name).run();
}

/** The ledger of one booking, in order (tests and, later, the trainer's bookings page). */
export async function listEffects(
  orgId: string,
  bookingId: string,
  db: Db,
): Promise<{ effect: string; status: "pending" | "running" | "done" }[]> {
  return (
    await unwrap(db)
      .prepare(queries.list)
      .bind(orgId, bookingId)
      .all<{ effect: string; status: "pending" | "running" | "done" }>()
  ).results;
}

/** Bookings of orgId that owe an effect now: the input of the retry job. */
export async function listBookingsOwingEffects(
  orgId: string,
  now: number,
  limit: number,
  db: Db,
): Promise<string[]> {
  const { results } = await unwrap(db)
    .prepare(queries.owing)
    .bind(orgId, now - STALE_RUN_SECONDS, limit)
    .all<{ bookingId: string }>();
  return results.map((r) => r.bookingId);
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = { queries };
