// Copyright 1822 LACROSSE LLC
// PLAN 8.2 step 3: the slot claim as one D1 batch. D1 runs a batch as one SQLite transaction: if
// any statement fails, none of the batch takes effect
// (https://developers.cloudflare.com/d1/worker-api/d1-database/, proven for this code by
// tests/unit/worker/claims.test.ts). Every function takes orgId first (SEC4).
//
// Invariants (proved by AC-7.4, tests/unit/worker/claim-race.test.ts):
// I1: for one trainer, no 15 minute cell is claimed by two occurrences that each have a live
//     booking. slot_claims has PRIMARY KEY (trainer_id, cell_start), so a cell holds one
//     occurrence; statement (a) first frees cells whose occurrence has no live booking, and
//     statement (c) inserts this occurrence's cells with a plain INSERT, so a cell still held by
//     a different, live occurrence is a primary key conflict that aborts the whole batch.
// I2: live bookings on an occurrence never exceed its capacity. Statement (d) inserts the booking
//     only while the live count (DM5) is below the occurrence's capacity. D1 runs one batch at a
//     time against a database, so the count and the insert cannot interleave with another claim.
import type { OwedEffect } from "../domain/effects.ts";
import type { Db } from "../platform/sql.ts";
import { unwrap } from "./handle.ts";
import { live } from "./live.ts";

export const UNSCOPED = [
  "isConstraintError", // pure helper: reads an error, no table
] as const;

export type HoldRequest = {
  bookingId: string;
  /** SHA-256 hex of the booker's private link token (SEC3). */
  tokenHash: string;
  /** Used only when this (session type, trainer, start) has no occurrence yet (step 3b). */
  newOccurrenceId: string;
  sessionTypeId: string;
  trainerId: string;
  startAt: number;
  endAt: number;
  /** Cell starts of the claim interval (src/domain/claim.ts), and their range [cellsFrom, cellsTo). */
  cells: readonly number[];
  cellsFrom: number;
  cellsTo: number;
  booker: { name: string; email: string; phone: string | null; athlete: string };
  priceCents: number;
  currency: string;
  policyJson: string;
  /** HMAC of the client network (src/platform/rate-limit.ts). */
  networkHash: string;
  /** HMAC of the client's wide network (IPv6 /48, or the IPv4 address). */
  wideNetworkHash: string;
  now: number;
  holdExpiresAt: number;
  limits: {
    perNetworkPerHour: number;
    perWideNetworkPerHour: number;
    liveHoldsPerEmail: number;
    upcomingPerEmail: number;
    windowSeconds: number;
  };
};

export type HoldResult =
  | { status: "held" }
  | { status: "taken" }
  | { status: "network-limit" }
  | { status: "wide-network-limit" }
  | { status: "email-limit" }
  | { status: "email-upcoming-limit" };

const queries = {
  // SEC5 retention: the rate log keeps only the current window.
  pruneRate: `DELETE FROM hold_rate_log WHERE created_at <= ?1`,
  // (a) Free the claim range's cells whose occurrence has no live booking (DM5).
  freeDead: `DELETE FROM slot_claims
    WHERE trainer_id = ?1 AND cell_start >= ?2 AND cell_start < ?3
      AND NOT EXISTS (SELECT 1 FROM bookings b
        WHERE b.occurrence_id = slot_claims.occurrence_id AND ${live("b", 4)})`,
  // (b) The occurrence, if absent. Capacity is copied from the session type now. Only an active
  // session type of orgId and this trainer can get one; otherwise (d) finds no occurrence.
  occurrence: `INSERT INTO occurrences (id, session_type_id, trainer_id, start_at, end_at,
    capacity, created_at)
    SELECT ?1, st.id, st.trainer_id, ?5, ?6, st.capacity, ?7 FROM session_types st
    WHERE st.id = ?2 AND st.org_id = ?3 AND st.trainer_id = ?4 AND st.active = 1
    ON CONFLICT (session_type_id, trainer_id, start_at) DO NOTHING`,
  // (c) One row per cell. Cells this occurrence already holds are skipped; a cell held by any
  // other occurrence is a primary key conflict, which aborts the batch (I1). An occurrence that
  // already has a live booking keeps the cells it stored when first booked and gets no new ones,
  // so a buffer lengthened since then does not turn every later booking of it into a conflict.
  // ?4 is now.
  cells: `INSERT INTO slot_claims (trainer_id, cell_start, occurrence_id, created_at)
    SELECT ?1, j.value, o.id, ?4
    FROM occurrences o, json_each(?5) j
    WHERE o.session_type_id = ?2 AND o.trainer_id = ?1 AND o.start_at = ?3
      AND NOT EXISTS (SELECT 1 FROM bookings b WHERE b.occurrence_id = o.id AND ${live("b", 4)})
      AND NOT EXISTS (SELECT 1 FROM slot_claims s
        WHERE s.trainer_id = ?1 AND s.cell_start = j.value AND s.occurrence_id = o.id)`,
  // (d) The booking, held for 10 minutes, only while (SEC5, all counted inside the batch):
  //   - live bookings < capacity (I2);
  //   - this email has fewer than ?16 live holds in this organization;
  //   - this email has fewer than ?22 upcoming bookings in this organization: live holds plus
  //     confirmed bookings whose session starts after now (a free booking confirms at once);
  //   - this network (/64 or IPv4) made fewer than ?19 holds in the last hour;
  //   - this wide network (/48 or IPv4) made fewer than ?21 holds in the last hour.
  // ?12 is now.
  booking: `INSERT INTO bookings (id, occurrence_id, org_id, status, booker_name, booker_email,
    booker_phone, athlete_first_name, manage_token_hash, hold_expires_at, price_cents_snapshot,
    currency, policy_snapshot_json, created_at)
    SELECT ?1, o.id, ?2, 'held', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12
    FROM occurrences o
    WHERE o.session_type_id = ?13 AND o.trainer_id = ?14 AND o.start_at = ?15
      AND (SELECT COUNT(*) FROM bookings b WHERE b.occurrence_id = o.id AND ${live("b", 12)})
        < o.capacity
      AND (SELECT COUNT(*) FROM bookings b WHERE b.org_id = ?2 AND b.booker_email = ?4
        AND b.status = 'held' AND b.hold_expires_at > ?12) < ?16
      AND (SELECT COUNT(*) FROM bookings b JOIN occurrences bo ON bo.id = b.occurrence_id
        WHERE b.org_id = ?2 AND b.booker_email = ?4
          AND ((b.status = 'held' AND b.hold_expires_at > ?12)
            OR (b.status = 'confirmed' AND bo.start_at > ?12))) < ?22
      AND (SELECT COUNT(*) FROM hold_rate_log r WHERE r.ip_hash = ?17 AND r.created_at > ?18)
        < ?19
      AND (SELECT COUNT(*) FROM hold_rate_log r WHERE r.wide_hash = ?20 AND r.created_at > ?18)
        < ?21`,
  // SEC5: count this hold against the network, only if (d) inserted it.
  rate: `INSERT INTO hold_rate_log (booking_id, ip_hash, wide_hash, created_at)
    SELECT ?1, ?2, ?4, ?3 WHERE EXISTS (SELECT 1 FROM bookings WHERE id = ?1)`,
  // Step 4, "if step d inserted 0 rows, write nothing": when the booking is absent, insert a row
  // that breaks slot_claims' CHECK (cell_start % 900 = 0). The failing statement rolls back the
  // whole batch, occurrence and cells included. It never inserts anything that stays.
  abortUnlessBooked: `INSERT INTO slot_claims (trainer_id, cell_start, occurrence_id, created_at)
    SELECT ?1, 1, 'rollback: no booking', 0
    WHERE NOT EXISTS (SELECT 1 FROM bookings WHERE id = ?2)`,
  // After an aborted batch: which limit, if any, stopped it.
  networkCount: `SELECT COUNT(*) AS n FROM hold_rate_log WHERE ip_hash = ?1 AND created_at > ?2`,
  wideCount: `SELECT COUNT(*) AS n FROM hold_rate_log WHERE wide_hash = ?1 AND created_at > ?2`,
  emailCount: `SELECT COUNT(*) AS n FROM bookings
    WHERE org_id = ?3 AND booker_email = ?1 AND status = 'held' AND hold_expires_at > ?2`,
  upcomingCount: `SELECT COUNT(*) AS n FROM bookings b JOIN occurrences o ON o.id = b.occurrence_id
    WHERE b.org_id = ?3 AND b.booker_email = ?1
      AND ((b.status = 'held' AND b.hold_expires_at > ?2)
        OR (b.status = 'confirmed' AND o.start_at > ?2))`,
  // 8.3 row "held / free session": held -> confirmed, only while the hold is live.
  confirm: `UPDATE bookings SET status = 'confirmed', confirmed_at = ?3
    WHERE id = ?2 AND org_id = ?1 AND status = 'held' AND hold_expires_at > ?3`,
  // S2/S3: one effect the confirmation owes, as a pending ledger row, in the same batch. Written
  // only if this batch confirmed the booking (confirmed_at is this batch's now); `seq` continues
  // the booking's order.
  owe: `INSERT INTO booking_effects (booking_id, effect, seq, effect_json, status, created_at)
    SELECT ?2, ?4, (SELECT COALESCE(MAX(e.seq) + 1, 0) FROM booking_effects e WHERE e.booking_id = ?2),
      ?5, 'pending', ?3
    WHERE EXISTS (SELECT 1 FROM bookings b WHERE b.id = ?2 AND b.org_id = ?1
      AND b.status = 'confirmed' AND b.confirmed_at = ?3)
    ON CONFLICT (booking_id, effect) DO NOTHING`,
} as const;

/**
 * Steps 3 and 4. Returns "held" when the booking was written; otherwise nothing was written and
 * the result says why: a limit (SEC5), or "taken" (a conflicting claim or a full occurrence).
 */
export async function holdSlot(orgId: string, r: HoldRequest, db: Db): Promise<HoldResult> {
  const sql = unwrap(db);
  const since = r.now - r.limits.windowSeconds;
  const b = r.booker;
  try {
    await sql.batch([
      sql.prepare(queries.pruneRate).bind(since),
      sql.prepare(queries.freeDead).bind(r.trainerId, r.cellsFrom, r.cellsTo, r.now),
      sql
        .prepare(queries.occurrence)
        .bind(r.newOccurrenceId, r.sessionTypeId, orgId, r.trainerId, r.startAt, r.endAt, r.now),
      sql
        .prepare(queries.cells)
        .bind(r.trainerId, r.sessionTypeId, r.startAt, r.now, JSON.stringify(r.cells)),
      sql
        .prepare(queries.booking)
        .bind(
          r.bookingId,
          orgId,
          b.name,
          b.email,
          b.phone,
          b.athlete,
          r.tokenHash,
          r.holdExpiresAt,
          r.priceCents,
          r.currency,
          r.policyJson,
          r.now,
          r.sessionTypeId,
          r.trainerId,
          r.startAt,
          r.limits.liveHoldsPerEmail,
          r.networkHash,
          since,
          r.limits.perNetworkPerHour,
          r.wideNetworkHash,
          r.limits.perWideNetworkPerHour,
          r.limits.upcomingPerEmail,
        ),
      sql.prepare(queries.rate).bind(r.bookingId, r.networkHash, r.now, r.wideNetworkHash),
      sql.prepare(queries.abortUnlessBooked).bind(r.trainerId, r.bookingId),
    ]);
    return { status: "held" };
  } catch (e) {
    // Only a constraint failure means the claim lost: the slot_claims primary key (I1) or the
    // deliberate CHECK of abortUnlessBooked. Anything else (D1 down, a bad statement) is a real
    // error for the 500 handler, which logs the route only (SEC10). The batch rolled back either
    // way, so nothing was written.
    if (!isConstraintError(e)) throw e;
    // Tell the booker why.
    const [net, mail, wide, upcoming] = await sql.batch([
      sql.prepare(queries.networkCount).bind(r.networkHash, since),
      sql.prepare(queries.emailCount).bind(b.email, r.now, orgId),
      sql.prepare(queries.wideCount).bind(r.wideNetworkHash, since),
      sql.prepare(queries.upcomingCount).bind(b.email, r.now, orgId),
    ]);
    const count = (x: { results?: unknown[] } | undefined) =>
      ((x?.results?.[0] as { n?: number } | undefined)?.n ?? 0) as number;
    if (count(net) >= r.limits.perNetworkPerHour) return { status: "network-limit" };
    if (count(wide) >= r.limits.perWideNetworkPerHour) return { status: "wide-network-limit" };
    if (count(mail) >= r.limits.liveHoldsPerEmail) return { status: "email-limit" };
    if (count(upcoming) >= r.limits.upcomingPerEmail) return { status: "email-upcoming-limit" };
    return { status: "taken" };
  }
}

/** SQLite reports a constraint failure as SQLITE_CONSTRAINT ("... constraint failed"). */
export function isConstraintError(e: unknown): boolean {
  return e instanceof Error && /SQLITE_CONSTRAINT|constraint failed/i.test(e.message);
}

/**
 * 8.3 "held / free session", and the effects the confirmation owes written as pending ledger
 * rows, in one batch (S3: a crash after it never loses them). False when the hold is gone
 * (expired, or not this org's); then no row is written.
 */
export async function confirmHold(
  orgId: string,
  bookingId: string,
  now: number,
  owed: readonly OwedEffect[],
  db: Db,
): Promise<boolean> {
  const sql = unwrap(db);
  const [confirmed] = await sql.batch([
    sql.prepare(queries.confirm).bind(orgId, bookingId, now),
    ...owed.map((o) =>
      sql.prepare(queries.owe).bind(orgId, bookingId, now, o.name, JSON.stringify(o.effect)),
    ),
  ]);
  return confirmed?.meta.changes === 1;
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = { queries };
