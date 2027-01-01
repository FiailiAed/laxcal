// Copyright 1822 LACROSSE LLC
// The public booking flow (PLAN 8.2, 8.3) as plain functions, with no HTTP and no views, so the
// routes in ./booking.ts and scripts/trace-booking.ts (AC-7.7) run exactly the same code.
import { confirmHold, holdSlot } from "../../db/claims.ts";
import { claimEffect, finishEffect, listOwedEffects, releaseEffect } from "../../db/effects.ts";
import { newId } from "../../db/ids.ts";
import { getOrgBySlug, type Organization } from "../../db/organizations.ts";
import { type EngineRows, loadBookerPage, loadEngineRows } from "../../db/public.ts";
import { getSessionTypeBySlug, type SessionType } from "../../db/session-types.ts";
import { availability, type Occurrence } from "../../domain/availability.ts";
import type { BookerValues } from "../../domain/booking-form.ts";
import { transition } from "../../domain/booking-states.ts";
import {
  type CalendarCheck,
  checkCalendar,
  claimPlan,
  HOLD_SECONDS,
  HOLDS_PER_NETWORK_PER_HOUR,
  HOLDS_PER_WIDE_NET,
  LIVE_HOLDS_PER_EMAIL,
  policySnapshot,
  RATE_WINDOW_SECONDS,
  UPCOMING_PER_EMAIL,
} from "../../domain/claim.ts";
import {
  type EffectHandlers,
  type EffectLedger,
  owe,
  type RunResult,
  runOwed,
} from "../../domain/effects.ts";
import { checkSlug } from "../../domain/org-setup.ts";
import { addDays, checkSessionSlug } from "../../domain/session-setup.ts";
import { type Described, describeAll, utcMidnight } from "../../domain/time.ts";
import { randomToken, sha256Hex } from "../../platform/crypto.ts";
import type { Db } from "../../platform/sql.ts";
import type { CalendarProvider } from "../../providers/calendar/index.ts";

/** GET /{org}/{session} shows this many local days (PLAN 9.1). */
export const DAYS_SHOWN = 14;

/** Milliseconds spent, for Server-Timing (SEC7). */
export type Timing = { db: number; avail: number };

const DAY = 86_400;

async function timed<T>(t: Timing, key: keyof Timing, work: () => Promise<T> | T): Promise<T> {
  const start = performance.now();
  try {
    return await work();
  } finally {
    t[key] += performance.now() - start;
  }
}

/**
 * Step 1 of every public page: the organization named by the slug. A slug that cannot be an
 * organization's (reserved, P6, or malformed) is not looked up.
 */
export async function findOrg(db: Db, slug: string, t: Timing): Promise<Organization | null> {
  if (!checkSlug(slug).ok) return null;
  return timed(t, "db", () => getOrgBySlug(slug, db));
}

/** The organization's active session type named by the slug. */
export async function findSessionType(
  db: Db,
  org: Organization,
  slug: string,
  t: Timing,
): Promise<SessionType | null> {
  if (!checkSessionSlug(slug).ok) return null;
  const st = await timed(t, "db", () => getSessionTypeBySlug(org.id, slug, db));
  return st && st.active === 1 ? st : null;
}

export type Slots = {
  /** Bookable starts on the DAYS_SHOWN local days from `fromDate`, ascending, described in org tz. */
  slots: (Described & { seatsLeft: number })[];
  /** The trainer's calendar connection, for step 2 of the claim. */
  calendar: EngineRows["calendar"];
};

/**
 * Engine input from D1 rows (PLAN 8.1). Occurrences of other session types, and of this type at
 * other starts, block exactly the cells stored in slot_claims for them, so a buffer changed after
 * booking never disagrees with I1.
 */
export function engineOccurrences(st: SessionType, rows: EngineRows): Occurrence[] {
  const key = (typeId: string, startAt: number) => `${typeId}@${startAt}`;
  const cells = new Map<string, { typeId: string; startAt: number; cells: number[] }>();
  for (const c of rows.claims) {
    const k = key(c.sessionTypeId, c.startAt);
    const entry = cells.get(k) ?? { typeId: c.sessionTypeId, startAt: c.startAt, cells: [] };
    entry.cells.push(c.cellStart);
    cells.set(k, entry);
  }
  const out: Occurrence[] = rows.seats.map((s) => {
    const stored = cells.get(key(st.id, s.startAt));
    cells.delete(key(st.id, s.startAt));
    return {
      sessionTypeId: st.id,
      startAt: s.startAt,
      endAt: s.endAt,
      capacity: s.capacity,
      liveSeats: s.liveSeats,
      bufferBeforeMin: st.bufferBeforeMin,
      bufferAfterMin: st.bufferAfterMin,
      ...(stored ? { claimedCells: stored.cells } : {}),
    };
  });
  // Live claims of other occurrences: only their cells matter here.
  for (const c of cells.values()) {
    out.push({
      sessionTypeId: c.typeId,
      startAt: c.startAt,
      endAt: c.startAt,
      capacity: 1,
      liveSeats: 1,
      bufferBeforeMin: 0,
      bufferAfterMin: 0,
      claimedCells: c.cells,
    });
  }
  return out;
}

/**
 * PLAN 8.1 for the DAYS_SHOWN local days from `fromDate` (org tz): one D1 batch, then the engine.
 * The engine is asked for a day more on each side (any zone is within 14 hours of UTC) and the
 * starts are then kept by their local date.
 */
export async function loadSlots(
  db: Db,
  org: Organization,
  st: SessionType,
  fromDate: string,
  now: number,
  t: Timing,
): Promise<Slots> {
  const lastDate = addDays(fromDate, DAYS_SHOWN - 1);
  const rows = await timed(t, "db", () =>
    loadEngineRows(
      org.id,
      {
        trainerId: st.trainerId,
        sessionTypeId: st.id,
        fromAt: utcMidnight(fromDate) - DAY,
        toAt: utcMidnight(lastDate) + 2 * DAY,
        fromDate: addDays(fromDate, -1),
        toDate: addDays(lastDate, 1),
        now,
      },
      db,
    ),
  );
  return { slots: await engineSlots(org, st, rows, fromDate, now, t), calendar: rows.calendar };
}

/**
 * The engine over rows already loaded (PLAN 8.1) for the DAYS_SHOWN local days from `fromDate`.
 * The rows may cover more days than that; the engine and the filter keep only these.
 */
export async function engineSlots(
  org: Organization,
  st: SessionType,
  rows: EngineRows,
  fromDate: string,
  now: number,
  t: Timing,
): Promise<Slots["slots"]> {
  const lastDate = addDays(fromDate, DAYS_SHOWN - 1);
  return timed(t, "avail", () => {
    const found = availability({
      rules: rows.rules,
      overrides: rows.overrides,
      busy: rows.busy,
      occurrences: engineOccurrences(st, rows),
      sessionType: st,
      rangeStart: utcMidnight(fromDate) - DAY,
      rangeEnd: utcMidnight(lastDate) + 2 * DAY,
      now,
      orgTz: org.tz,
    });
    const described = describeAll(
      found.map((s) => s.startAt),
      org.tz,
    );
    return described
      .map((d, i) => ({ ...d, seatsLeft: found[i]?.seatsLeft ?? 0 }))
      .filter((d) => d.date >= fromDate && d.date <= lastDate);
  });
}

/** An organization's active session type with its engine rows, loaded in one D1 round trip. */
export type Bookable = {
  org: Organization;
  st: SessionType;
  rows: EngineRows;
  /** The local dates the rows cover: [from, to]. */
  covered: { from: string; to: string };
};

/** The UTC calendar date of an instant, 'YYYY-MM-DD'. */
export function utcDate(t: number): string {
  return new Date(t * 1000).toISOString().slice(0, 10);
}

/**
 * Step 1 of the booker pages in ONE D1 round trip (C3): the organization and its active session
 * type named by the URL's slugs, and the engine rows for the days around `guess`. The page's real
 * first day depends on the organization's time zone, which is only known after the query, so the
 * rows cover two more days on each side: every zone's local date is within one day of the UTC
 * date, and the engine needs one day on each side. A slug that cannot name an organization or a
 * session type (reserved, P6, or malformed) is not looked up.
 */
export async function loadBookable(
  db: Db,
  orgSlug: string,
  typeSlug: string,
  guess: string,
  now: number,
  t: Timing,
): Promise<Bookable | null> {
  if (!checkSlug(orgSlug).ok || !checkSessionSlug(typeSlug).ok) return null;
  const from = addDays(guess, -2);
  const to = addDays(guess, DAYS_SHOWN + 1);
  const r = await timed(t, "db", () =>
    loadBookerPage(
      orgSlug,
      typeSlug,
      { fromAt: utcMidnight(from), toAt: utcMidnight(to) + DAY, fromDate: from, toDate: to, now },
      db,
    ),
  );
  if (!r.org || !r.sessionType) return null;
  return { org: r.org, st: r.sessionType, rows: r.rows, covered: { from, to } };
}

/**
 * The slots of the DAYS_SHOWN days from `fromDate`, from the rows loadBookable read when they
 * cover those days (the usual case: no further query), else with one more round trip (a `from`
 * clamped to today or to the horizon, far from the guess).
 */
export async function slotsAt(
  db: Db,
  b: Bookable,
  fromDate: string,
  now: number,
  t: Timing,
): Promise<Slots> {
  const lastDate = addDays(fromDate, DAYS_SHOWN - 1);
  const inside = addDays(fromDate, -1) >= b.covered.from && addDays(lastDate, 1) <= b.covered.to;
  if (!inside) return loadSlots(db, b.org, b.st, fromDate, now, t);
  return {
    slots: await engineSlots(b.org, b.st, b.rows, fromDate, now, t),
    calendar: b.rows.calendar,
  };
}

export type BookDeps = {
  now: () => number;
  calendar: CalendarProvider;
  effects: EffectHandlers;
  sleep: (ms: number) => Promise<void>;
  /** The S2 ledger of an organization. Default: D1 (ledgerFor). Tests pass a failing one. */
  ledger?: (orgId: string, db: Db) => EffectLedger;
};

/** The D1 ledger of one organization (src/db/effects.ts). */
export function ledgerFor(orgId: string, db: Db, now: () => number): EffectLedger {
  return {
    owed: (id) => listOwedEffects(orgId, id, db),
    claim: (id, name) => claimEffect(orgId, id, name, now(), db),
    done: async (id, name, token) => {
      await finishEffect(orgId, id, name, token, now(), db);
    },
    release: async (id, name, token) => {
      await releaseEffect(orgId, id, name, token, db);
    },
  };
}

/**
 * The retry path (S2, S3): carries out every effect the booking still owes, in order. bookFree
 * calls it right after confirming; a later job calls it for each booking listed by
 * listBookingsOwingEffects (src/db/effects.ts), which includes runs that died more than 5 minutes
 * ago.
 */
export function runBookingEffects(
  db: Db,
  deps: Pick<BookDeps, "now" | "effects" | "ledger">,
  orgId: string,
  bookingId: string,
): Promise<RunResult> {
  const ledger = deps.ledger ? deps.ledger(orgId, db) : ledgerFor(orgId, db, deps.now);
  return runOwed(bookingId, deps.effects, ledger);
}

export type BookResult =
  | { ok: true; bookingId: string; token: string; effects: RunResult | null; confirmed: boolean }
  | {
      ok: false;
      reason:
        | "conflict"
        | "calendar-unavailable"
        | "taken"
        | "network-limit"
        | "wide-network-limit"
        | "email-limit"
        | "email-upcoming-limit";
    };

/**
 * PLAN 8.2 steps 2 to 5 for a free session, then 8.3 "none -> held -> confirmed". The caller has
 * already validated the form, the form token and the start (step 1). Returns the booker's private
 * link token; only its SHA-256 is stored (SEC3).
 */
export async function bookFree(
  db: Db,
  deps: BookDeps,
  org: Organization,
  st: SessionType,
  startAt: number,
  booker: BookerValues,
  /** HMACs of the client's /64 (or IPv4) and /48 (or IPv4), src/platform/rate-limit.ts. */
  networks: { narrow: string; wide: string },
  calendar: EngineRows["calendar"],
  t: Timing,
): Promise<BookResult> {
  const now = deps.now();
  const plan = claimPlan(st, startAt);

  // Step 2: the trainer's calendar, if connected.
  const check: CalendarCheck = await checkCalendar(
    calendar,
    () =>
      deps.calendar.freeBusy(
        { trainerId: st.trainerId },
        [],
        plan.interval.startAt,
        plan.interval.endAt,
      ),
    plan.interval,
    now,
    deps.sleep,
  );
  if (check === "conflict") return { ok: false, reason: "conflict" };
  if (check === "unavailable") return { ok: false, reason: "calendar-unavailable" };

  // Steps 3 and 4: the claim batch.
  const token = randomToken(16);
  const bookingId = newId();
  const held = await timed(t, "db", async () =>
    holdSlot(
      org.id,
      {
        bookingId,
        tokenHash: await sha256Hex(token),
        newOccurrenceId: newId(),
        sessionTypeId: st.id,
        trainerId: st.trainerId,
        startAt,
        endAt: plan.endAt,
        cells: plan.cells,
        cellsFrom: plan.first,
        cellsTo: plan.end,
        booker,
        priceCents: st.priceCents,
        currency: st.currency,
        policyJson: policySnapshot(org),
        networkHash: networks.narrow,
        wideNetworkHash: networks.wide,
        now,
        holdExpiresAt: now + HOLD_SECONDS,
        limits: {
          perNetworkPerHour: HOLDS_PER_NETWORK_PER_HOUR,
          perWideNetworkPerHour: HOLDS_PER_WIDE_NET,
          liveHoldsPerEmail: LIVE_HOLDS_PER_EMAIL,
          upcomingPerEmail: UPCOMING_PER_EMAIL,
          windowSeconds: RATE_WINDOW_SECONDS,
        },
      },
      db,
    ),
  );
  if (held.status !== "held") return { ok: false, reason: held.status };

  // 8.3: none -> held (claim succeeded), then held -> confirmed (free session). Pure decisions;
  // the D1 write and the effects follow them.
  const toHeld = transition("none", { type: "claim_succeeded", paid: false });
  const toConfirmed = transition(toHeld.ok ? toHeld.state : "none", { type: "free_session" });
  if (!toConfirmed.ok) throw new Error("booking state machine refused a free booking");
  // The state change and the effects it owes, in one batch (S3).
  const confirmed = await timed(t, "db", () =>
    confirmHold(org.id, bookingId, deps.now(), owe(toConfirmed.effects), db),
  );
  let effects: RunResult | null = null;
  if (confirmed) {
    try {
      effects = await timed(t, "db", () => runBookingEffects(db, deps, org.id, bookingId));
    } catch {
      // The booking is confirmed and its effects are in the ledger for the retry path. The booker
      // still gets their link. A fixed code only: no token, email or error text (SEC10).
      console.error("error: booking effects deferred");
    }
  }
  return { ok: true, bookingId, token, effects, confirmed };
}
