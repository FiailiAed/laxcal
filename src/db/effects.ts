// Copyright 1822 LACROSSE LLC
// booking_effects: the S2 ledger (PLAN 8.3) behind src/domain/effects.ts. One row per booking ID
// plus effect name. Every function takes orgId first and touches only that organization's
// bookings (SEC4).
import type { Db } from "../platform/sql.ts";
import { unwrap } from "./handle.ts";

export const UNSCOPED = [] as const;

/** A 'running' row older than this is taken to be from a run that died, and may be reclaimed. */
export const STALE_RUN_SECONDS = 300;

const queries = {
  // Claims the name unless it is done, or running and recent. ?4 is now, ?5 the stale cutoff.
  claim: `INSERT INTO booking_effects (booking_id, effect, status, created_at)
    SELECT ?2, ?3, 'running', ?4
    WHERE EXISTS (SELECT 1 FROM bookings b WHERE b.id = ?2 AND b.org_id = ?1)
    ON CONFLICT (booking_id, effect) DO UPDATE SET created_at = excluded.created_at
      WHERE booking_effects.status = 'running' AND booking_effects.created_at < ?5`,
  done: `UPDATE booking_effects SET status = 'done', done_at = ?4
    WHERE booking_id = ?2 AND effect = ?3 AND status = 'running'
      AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = ?2 AND b.org_id = ?1)`,
  release: `DELETE FROM booking_effects
    WHERE booking_id = ?2 AND effect = ?3 AND status = 'running'
      AND EXISTS (SELECT 1 FROM bookings b WHERE b.id = ?2 AND b.org_id = ?1)`,
  list: `SELECT e.effect, e.status FROM booking_effects e
    JOIN bookings b ON b.id = e.booking_id AND b.org_id = ?1
    WHERE e.booking_id = ?2 ORDER BY e.created_at, e.effect`,
} as const;

/** The names this caller now owns: newly claimed, or reclaimed from a stale run. One batch. */
export async function claimEffects(
  orgId: string,
  bookingId: string,
  names: readonly string[],
  now: number,
  db: Db,
): Promise<Set<string>> {
  const sql = unwrap(db);
  const results = await sql.batch(
    names.map((n) =>
      sql.prepare(queries.claim).bind(orgId, bookingId, n, now, now - STALE_RUN_SECONDS),
    ),
  );
  return new Set(names.filter((_, i) => results[i]?.meta.changes === 1));
}

export async function finishEffects(
  orgId: string,
  bookingId: string,
  names: readonly string[],
  now: number,
  db: Db,
): Promise<void> {
  const sql = unwrap(db);
  await sql.batch(names.map((n) => sql.prepare(queries.done).bind(orgId, bookingId, n, now)));
}

export async function releaseEffects(
  orgId: string,
  bookingId: string,
  names: readonly string[],
  db: Db,
): Promise<void> {
  const sql = unwrap(db);
  await sql.batch(names.map((n) => sql.prepare(queries.release).bind(orgId, bookingId, n)));
}

/** The ledger of one booking, oldest first (tests and, later, the trainer's bookings page). */
export async function listEffects(
  orgId: string,
  bookingId: string,
  db: Db,
): Promise<{ effect: string; status: "running" | "done" }[]> {
  return (
    await unwrap(db)
      .prepare(queries.list)
      .bind(orgId, bookingId)
      .all<{ effect: string; status: "running" | "done" }>()
  ).results;
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = { queries };
