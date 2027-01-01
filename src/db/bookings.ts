// Copyright 1822 LACROSSE LLC
// bookings as read by the booker page, the bookings page and the week view. Writes belong to the
// claim batch and the state machine (PLAN 8.2, 8.3). Trainer-facing functions take orgId first
// (SEC4). Booker email and phone are returned to callers only; they MUST NOT be logged (SEC10).
import type { Db } from "../platform/sql.ts";
import { unwrap } from "./handle.ts";
import { live } from "./live.ts";

export const UNSCOPED = [
  "getBookingByTokenHash", // booker: the private token is the only key a booker has (SEC3)
  "pageNumber", // pure helper: clamps a page number, reads no table
] as const;

export type BookingStatus = "held" | "confirmed" | "expired" | "cancelled" | "refunded";

export type BookerBooking = {
  id: string;
  orgId: string;
  status: BookingStatus;
  bookerName: string;
  bookerEmail: string;
  bookerPhone: string | null;
  athleteFirstName: string | null;
  holdExpiresAt: number | null;
  priceCentsSnapshot: number;
  currency: string;
  policySnapshotJson: string;
  confirmedAt: number | null;
  cancelledAt: number | null;
  occurrenceId: string;
  startAt: number;
  endAt: number;
  sessionTypeId: string;
  sessionSlug: string;
  sessionName: string;
  minutes: number;
  locationName: string | null;
  locationAddress: string | null;
  orgSlug: string;
  orgName: string;
  orgTz: string;
  themePrimary: string | null;
  themeBg: string | null;
  themeText: string | null;
};

export type BookingRow = {
  id: string;
  status: BookingStatus;
  bookerName: string;
  bookerEmail: string;
  athleteFirstName: string | null;
  needsAttention: number;
  needsAttentionReason: string | null;
  createdAt: number;
  startAt: number;
  sessionName: string;
};

export type WeekBooking = {
  id: string;
  status: BookingStatus;
  bookerName: string;
  athleteFirstName: string | null;
  needsAttention: number;
  startAt: number;
  endAt: number;
  sessionTypeId: string;
  sessionName: string;
};

/**
 * Statuses on the bookings page. Held and expired rows are unfinished checkouts and are hidden,
 * unless they need attention (for example a late payment whose refund failed stays expired).
 */
export const LISTED_STATUSES = ["confirmed", "cancelled", "refunded"] as const;

export const BOOKINGS_PAGE_SIZE = 25;
/** Highest page served (250,000 bookings). Larger, NaN or infinite pages are clamped. */
export const MAX_BOOKINGS_PAGE = 10_000;

const queries = {
  byToken: `SELECT b.id, b.org_id AS orgId, b.status, b.booker_name AS bookerName,
    b.booker_email AS bookerEmail, b.booker_phone AS bookerPhone,
    b.athlete_first_name AS athleteFirstName, b.hold_expires_at AS holdExpiresAt,
    b.price_cents_snapshot AS priceCentsSnapshot, b.currency,
    b.policy_snapshot_json AS policySnapshotJson, b.confirmed_at AS confirmedAt,
    b.cancelled_at AS cancelledAt, o.id AS occurrenceId, o.start_at AS startAt, o.end_at AS endAt,
    st.id AS sessionTypeId, st.slug AS sessionSlug, st.name AS sessionName, st.minutes,
    l.name AS locationName, l.address AS locationAddress, org.slug AS orgSlug,
    org.name AS orgName, org.tz AS orgTz, org.theme_primary AS themePrimary,
    org.theme_bg AS themeBg, org.theme_text AS themeText
    FROM bookings b
    JOIN occurrences o ON o.id = b.occurrence_id
    JOIN session_types st ON st.id = o.session_type_id AND st.org_id = b.org_id
    JOIN organizations org ON org.id = b.org_id
    LEFT JOIN locations l ON l.id = st.location_id AND l.org_id = b.org_id
    WHERE b.manage_token_hash = ?`,
  page: `SELECT b.id, b.status, b.booker_name AS bookerName, b.booker_email AS bookerEmail,
    b.athlete_first_name AS athleteFirstName, b.needs_attention AS needsAttention,
    b.needs_attention_reason AS needsAttentionReason, b.created_at AS createdAt,
    o.start_at AS startAt, st.name AS sessionName
    FROM bookings b
    JOIN occurrences o ON o.id = b.occurrence_id
    JOIN session_types st ON st.id = o.session_type_id
    WHERE b.org_id = ? AND (b.status IN ('confirmed', 'cancelled', 'refunded') OR b.needs_attention = 1)
    ORDER BY b.needs_attention DESC, b.created_at DESC, b.id DESC
    LIMIT ? OFFSET ?`,
  week: `SELECT b.id, b.status, b.booker_name AS bookerName,
    b.athlete_first_name AS athleteFirstName, b.needs_attention AS needsAttention,
    o.start_at AS startAt, o.end_at AS endAt, st.id AS sessionTypeId, st.name AS sessionName
    FROM occurrences o
    JOIN bookings b ON b.occurrence_id = o.id
    JOIN session_types st ON st.id = o.session_type_id
    WHERE o.trainer_id = ?1 AND o.start_at >= ?2 AND o.start_at < ?3 AND b.org_id = ?4
      AND ${live("b", 5)}
    ORDER BY o.start_at, b.id`,
} as const;

/** GET /b/{token}: the booking whose manage token hashes to tokenHash (SHA-256, hex). */
export function getBookingByTokenHash(tokenHash: string, db: Db): Promise<BookerBooking | null> {
  return unwrap(db).prepare(queries.byToken).bind(tokenHash).first<BookerBooking>();
}

/**
 * GET /app/bookings?page=: 25 rows, needs attention first, then newest. `page` starts at 1.
 * One extra row is read so the pager knows whether a next page exists without a count query (C3).
 */
export async function listBookingsPage(
  orgId: string,
  page: number,
  db: Db,
): Promise<{ rows: BookingRow[]; hasNext: boolean }> {
  const n = pageNumber(page);
  const { results } = await unwrap(db)
    .prepare(queries.page)
    .bind(orgId, BOOKINGS_PAGE_SIZE + 1, (n - 1) * BOOKINGS_PAGE_SIZE)
    .all<BookingRow>();
  return {
    rows: results.slice(0, BOOKINGS_PAGE_SIZE),
    hasNext: results.length > BOOKINGS_PAGE_SIZE,
  };
}

/** A page number from untrusted input: 1 for NaN, 0, negatives or Infinity; at most MAX_BOOKINGS_PAGE. */
export function pageNumber(page: number): number {
  if (!Number.isFinite(page)) return 1;
  return Math.min(MAX_BOOKINGS_PAGE, Math.max(1, Math.floor(page)));
}

/** GET /app?week=: the trainer's live bookings in this organization starting in [fromAt, toAt). */
export async function listWeekBookings(
  orgId: string,
  trainerId: string,
  fromAt: number,
  toAt: number,
  now: number,
  db: Db,
): Promise<WeekBooking[]> {
  return (
    await unwrap(db)
      .prepare(queries.week)
      .bind(trainerId, fromAt, toAt, orgId, now)
      .all<WeekBooking>()
  ).results;
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = { queries };
