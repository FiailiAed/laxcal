// Copyright 1822 LACROSSE LLC
// PLAN 8.2, the pure half of the slot claim: which cells a booking claims, the calendar check of
// step 2 with its fallback, the hold length and the SEC5 limits. The D1 batch of step 3 is
// src/db/claims.ts. No I/O here: the calendar call is passed in.
import { CELL_SECONDS, claimCells, claimInterval, type Interval } from "./cells.ts";

/** Step 3d: a hold lasts 10 minutes. Expiry is computed (DM5), never a job. */
export const HOLD_SECONDS = 600;

/** SEC5: holds per client network per rolling hour, and live holds per email. */
export const HOLDS_PER_NETWORK_PER_HOUR = 10;
export const LIVE_HOLDS_PER_EMAIL = 2;
/**
 * WP7 security review M1: holds per wide network (an IPv6 /48; an IPv4 address is its own) per
 * rolling hour. One /48 holds 65,536 /64s, so the /64 limit alone does not cap one subscriber.
 */
export const HOLDS_PER_WIDE_NET = 30;
/**
 * WP7 security review M1: per booker email, per organization, at most this many bookings that
 * are still ahead: live holds plus confirmed bookings whose session has not started. A free
 * booking is confirmed at once, so the live-hold limit alone never stops someone from taking
 * every free slot. Colin may change this number.
 */
export const UPCOMING_PER_EMAIL = 4;
export const RATE_WINDOW_SECONDS = 3600;

/** Step 2: the calendar answer is awaited at most this long. */
export const FREEBUSY_TIMEOUT_MS = 3000;
/** Step 2 fallback: a sync this recent is trusted when the calendar does not answer. */
export const SYNC_FRESH_SECONDS = 20 * 60;

export type ClaimShape = {
  minutes: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
};

export type ClaimPlan = {
  startAt: number;
  endAt: number;
  /** Start minus buffer before, to end plus buffer after. */
  interval: Interval;
  /** Every 15 minute cell the interval touches: one slot_claims row each. */
  cells: number[];
  /** The cells as a range: [first, end). Step 3a clears dead claims in exactly this range. */
  first: number;
  end: number;
};

export function claimPlan(st: ClaimShape, startAt: number): ClaimPlan {
  const endAt = startAt + st.minutes * 60;
  const interval = claimInterval(startAt, endAt, st.bufferBeforeMin, st.bufferAfterMin);
  const cells = claimCells(interval);
  const first = cells[0] ?? 0;
  return { startAt, endAt, interval, cells, first, end: first + cells.length * CELL_SECONDS };
}

/** The trainer's calendar connection, as far as step 2 needs it. */
export type CalendarState = { status: "ok" | "needs_reconnect"; lastSyncAt: number | null };

export type CalendarCheck = "free" | "conflict" | "unavailable";

const TIMEOUT: unique symbol = Symbol("timeout");

/**
 * Step 2. `freeBusy` asks the trainer's calendar for busy time in the claim interval.
 * - No connection, or one that needs reconnecting: nothing to ask; busy time already synced into
 *   D1 was applied by the availability engine. ("free")
 * - An answer with busy time overlapping the interval: "conflict" (re-render the time list).
 * - An error, or no answer within FREEBUSY_TIMEOUT_MS: proceed ("free") if the last sync is under
 *   20 minutes old, otherwise refuse with a retry message ("unavailable").
 * `sleep` is injected so tests need not wait 3 seconds.
 */
export async function checkCalendar(
  conn: CalendarState | null,
  freeBusy: () => Promise<readonly Interval[]>,
  interval: Interval,
  now: number,
  sleep: (ms: number) => Promise<void>,
): Promise<CalendarCheck> {
  if (conn === null || conn.status !== "ok") return "free";
  let busy: readonly Interval[] | typeof TIMEOUT | null;
  try {
    busy = await Promise.race([
      freeBusy(),
      sleep(FREEBUSY_TIMEOUT_MS).then((): typeof TIMEOUT => TIMEOUT),
    ]);
  } catch {
    busy = null;
  }
  if (busy === null || busy === TIMEOUT) {
    const fresh = conn.lastSyncAt !== null && now - conn.lastSyncAt < SYNC_FRESH_SECONDS;
    return fresh ? "free" : "unavailable";
  }
  return busy.some((b) => b.startAt < interval.endAt && interval.startAt < b.endAt)
    ? "conflict"
    : "free";
}

/** The organization's policy at booking time; the booking keeps it (AC-12.1 reads this copy). */
export function policySnapshot(org: { cancelCutoffHours: number; refundRule: string }): string {
  return JSON.stringify({ cancelCutoffHours: org.cancelCutoffHours, refundRule: org.refundRule });
}
