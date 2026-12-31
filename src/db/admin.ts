// Copyright 1822 LACROSSE LLC
// GET /admin: weekly counts across all organizations. Admin only (allowlist, WP15).
import type { Db } from "../platform/sql.ts";
import { unwrap } from "./handle.ts";

export const UNSCOPED = [
  "weeklyCounts", // admin: counts across every organization by design
] as const;

/** Event names counted on /admin, in column order (AC-15.1). */
export const ADMIN_EVENTS = [
  "trainer_signed_up",
  "calendar_connected",
  "stripe_connected",
  "first_booking",
  "booking_paid",
] as const;

export type AdminEvent = (typeof ADMIN_EVENTS)[number];

export type WeekCounts = { weekStart: number } & Record<AdminEvent, number>;

const WEEK = 7 * 86_400;

const queries = {
  // D1 binds a JavaScript number as REAL, so the difference is cast before the integer division.
  weekly: `SELECT CAST(at - ?1 AS INTEGER) / ${WEEK} AS week, name, COUNT(*) AS n FROM events
    WHERE name IN ('trainer_signed_up', 'calendar_connected', 'stripe_connected', 'first_booking',
      'booking_paid')
      AND at >= ?1 AND at < ?2
    GROUP BY week, name`,
} as const;

/** Counts per week for `weeks` weeks starting at fromAt (unix seconds, e.g. a Monday 00:00 UTC). */
export async function weeklyCounts(fromAt: number, weeks: number, db: Db): Promise<WeekCounts[]> {
  const { results } = await unwrap(db)
    .prepare(queries.weekly)
    .bind(fromAt, fromAt + weeks * WEEK)
    .all<{ week: number; name: AdminEvent; n: number }>();
  const out: WeekCounts[] = Array.from({ length: weeks }, (_, i) => ({
    weekStart: fromAt + i * WEEK,
    trainer_signed_up: 0,
    calendar_connected: 0,
    stripe_connected: 0,
    first_booking: 0,
    booking_paid: 0,
  }));
  for (const r of results) {
    const row = out[r.week];
    if (row) row[r.name] = r.n;
  }
  return out;
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = { queries };
