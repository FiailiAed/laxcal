// Copyright 1822 LACROSSE LLC
// AC-3.4: every budget fixture seeds into the real local D1, and the src/db query each page will
// use returns the worst case the fixture promises (PLAN 9.1).
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { ADMIN_EVENTS, weeklyCounts } from "../../../src/db/admin.ts";
import {
  listBusyIntervals,
  listOverrides,
  listOwnBusyBlocks,
  listRules,
} from "../../../src/db/availability.ts";
import {
  BOOKINGS_PAGE_SIZE,
  getBookingByTokenHash,
  listBookingsPage,
  listWeekBookings,
  MAX_BOOKINGS_PAGE,
  pageNumber,
} from "../../../src/db/bookings.ts";
import { listOccurrenceSeats } from "../../../src/db/occurrences.ts";
import { getOrgBySlug } from "../../../src/db/organizations.ts";
import {
  getSessionTypeBySlug,
  listActiveSessionTypes,
  listLocations,
  listSessionTypes,
} from "../../../src/db/session-types.ts";
import { listMembers } from "../../../src/db/users.ts";
import { database } from "../../../src/platform/database.ts";
import {
  ADMIN_FROM,
  ADMIN_WEEKS,
  adminCount,
  BOOKINGS_PAGE,
  BUDGET_FIXTURES,
  CONFIRMED_LINK,
  LIST_ROWS,
  SESSION_PAGE,
  WEEK_EVENTS,
} from "../../fixtures/db/budget.ts";
import { DAY, FIXTURE_NOW, fakeHash, fid, merge, seed } from "../../fixtures/db/core.ts";
import { rawSql } from "../../fixtures/db/raw.ts";

const db = database(env);
const NOW = FIXTURE_NOW;

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function org(slug: string) {
  const o = await getOrgBySlug(slug, db);
  if (!o) throw new Error(`fixture org ${slug} missing`);
  return o;
}

beforeAll(async () => {
  // All eight together: each builder uses its own key, so they coexist.
  await seed(
    rawSql,
    merge("all budget fixtures", ...Object.values(BUDGET_FIXTURES).map((b) => b())),
  );
});

describe("AC-3.4: budget fixtures", () => {
  it("GET /{org}: 20 session types", async () => {
    const o = await org("fx-org-page");
    const list = await listActiveSessionTypes(o.id, db);
    expect(list).toHaveLength(20);
    expect(list.every((s) => s.name.length === 80 && s.locationName?.length === 80)).toBe(true);
  });

  it("GET /{org}/{session}: 14 days of 40 starts, each with live seats", async () => {
    const o = await org("fx-session-page");
    const st = await getSessionTypeBySlug(o.id, "fx-session-00", db);
    expect(st?.minutes).toBe(SESSION_PAGE.minutes);
    const rules = await listRules(o.id, st?.trainerId ?? "", db);
    expect(rules).toHaveLength(7);
    // 08:00 to 18:00 holds exactly 40 fifteen-minute starts.
    for (const r of rules) {
      const [sh, sm] = r.startLocal.split(":").map(Number);
      const [eh, em] = r.endLocal.split(":").map(Number);
      expect(((eh ?? 0) * 60 + (em ?? 0) - (sh ?? 0) * 60 - (sm ?? 0)) / 15).toBe(
        SESSION_PAGE.startsPerDay,
      );
    }
    const seats = await listOccurrenceSeats(o.id, st?.id ?? "", NOW, NOW + 14 * DAY, NOW, db);
    expect(seats).toHaveLength(SESSION_PAGE.days * SESSION_PAGE.startsPerDay);
    expect(seats.every((s) => s.capacity - s.liveSeats === SESSION_PAGE.capacity - 1)).toBe(true);
  });

  it("GET /{org}/{session}/book: the longest policy", async () => {
    const o = await org("fx-book-page");
    expect(o.cancelCutoffHours).toBe(168);
    const st = await getSessionTypeBySlug(o.id, "fx-session-00", db);
    expect(st?.priceCents).toBe(0); // free, so the page shows the form (WP7 review S6)
    expect(st?.locationAddress).toHaveLength(200);
  });

  it("GET /b/{token}: a confirmed booking found by the SHA-256 of its token", async () => {
    const bk = await getBookingByTokenHash(await sha256Hex(CONFIRMED_LINK), db);
    expect(bk?.status).toBe("confirmed");
    expect(bk?.bookerEmail).toHaveLength(254);
    expect(bk?.orgSlug).toBe("fx-confirmed");
    expect(await getBookingByTokenHash(await sha256Hex("guessed"), db)).toBeNull();
  });

  it("GET /app?week=: 60 events in one week", async () => {
    const o = await org("fx-week");
    const st = await getSessionTypeBySlug(o.id, "fx-session-00", db);
    const trainer = st?.trainerId ?? "";
    const from = NOW;
    const to = NOW + 7 * DAY;
    const booked = await listWeekBookings(o.id, trainer, from, to, NOW, db);
    const own = await listOwnBusyBlocks(o.id, trainer, trainer, from, to, db);
    expect(booked.length + own.length).toBe(WEEK_EVENTS);
    expect(own.every((b) => b.title?.length === 80)).toBe(true);
    // The same blocks block availability, without titles (DM4).
    const busy = await listBusyIntervals(o.id, trainer, from, to, db);
    expect(busy).toHaveLength(own.length);
    expect(Object.keys(busy[0] ?? {}).sort()).toEqual(["endAt", "startAt"]);
  });

  it("GET /app/bookings: 25 rows, needs attention first, and a next page", async () => {
    const o = await org("fx-bookings-page");
    const p1 = await listBookingsPage(o.id, 1, db);
    expect(p1.rows).toHaveLength(BOOKINGS_PAGE_SIZE);
    expect(p1.hasNext).toBe(true);
    const flags = p1.rows.map((r) => r.needsAttention);
    expect(flags.slice(0, BOOKINGS_PAGE.needsAttention)).toEqual(
      Array(BOOKINGS_PAGE.needsAttention).fill(1),
    );
    expect(flags.slice(BOOKINGS_PAGE.needsAttention).every((f) => f === 0)).toBe(true);
    const created = p1.rows.slice(BOOKINGS_PAGE.needsAttention).map((r) => r.createdAt);
    expect(created).toEqual([...created].sort((x, y) => y - x));
    const all = [
      ...p1.rows,
      ...(await listBookingsPage(o.id, 2, db)).rows,
      ...(await listBookingsPage(o.id, 3, db)).rows,
    ];
    expect(new Set(all.map((r) => r.id)).size).toBe(BOOKINGS_PAGE.total);
    expect((await listBookingsPage(o.id, 3, db)).hasNext).toBe(false);
  });

  it("GET /app/sessions, /app/hours, /app/settings: 20 rows each", async () => {
    const o = await org("fx-lists");
    const page = { limit: LIST_ROWS, offset: 0 };
    const sts = await listSessionTypes(o.id, page, db);
    expect(sts).toHaveLength(LIST_ROWS);
    expect(await listLocations(o.id, page, db)).toHaveLength(LIST_ROWS);
    expect(await listMembers(o.id, page, db)).toHaveLength(LIST_ROWS);
    const trainer = sts[0]?.trainerId ?? "";
    expect(await listRules(o.id, trainer, db)).toHaveLength(LIST_ROWS);
    expect(await listOverrides(o.id, trainer, "2030-01-01", "2030-12-31", db)).toHaveLength(
      LIST_ROWS,
    );
  });

  it("GET /admin: 26 weeks of counts", async () => {
    const weeks = await weeklyCounts(ADMIN_FROM, ADMIN_WEEKS, db);
    expect(weeks).toHaveLength(ADMIN_WEEKS);
    weeks.forEach((w, i) => {
      ADMIN_EVENTS.forEach((name, n) => {
        expect(w[name], `week ${i} ${name}`).toBe(adminCount(i, n));
      });
    });
  });
});

describe("bookings page rules", () => {
  it("an expired or held booking that needs attention is listed first; others stay hidden", async () => {
    const o = await org("fx-confirmed");
    const occ = fid("confirmed:occ:0");
    const add = (id: string, status: string, attention: number, hold: number | null, at: number) =>
      rawSql
        .prepare(
          `INSERT INTO bookings (id, occurrence_id, org_id, status, booker_name, booker_email,
            manage_token_hash, hold_expires_at, price_cents_snapshot, currency, policy_snapshot_json,
            needs_attention, needs_attention_reason, created_at)
           VALUES (?, ?, ?, ?, 'Fixture Late Payer', 'late@example.com', ?, ?, 0, 'usd', '{}', ?, ?, ?)`,
        )
        .bind(
          id,
          occ,
          o.id,
          status,
          fakeHash(id),
          hold,
          attention,
          attention ? "refund failed" : null,
          at,
        );
    await rawSql.batch([
      // Oldest of all, so only needs_attention can put it first.
      add(fid("late:expired"), "expired", 1, null, NOW - 30 * DAY),
      add(fid("late:held"), "held", 1, NOW - 10, NOW - 29 * DAY),
      add(fid("plain:expired"), "expired", 0, null, NOW),
      add(fid("plain:held"), "held", 0, NOW + 600, NOW),
    ]);
    const { rows } = await listBookingsPage(o.id, 1, db);
    expect(rows.map((r) => [r.status, r.needsAttention])).toEqual([
      ["held", 1],
      ["expired", 1],
      ["confirmed", 0],
    ]);
  });

  it.each([
    ["NaN", Number.NaN],
    ["0", 0],
    ["-3", -3],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["-Infinity", Number.NEGATIVE_INFINITY],
    ["1.7", 1.7],
  ])("page %s is served as page 1", async (_label, page) => {
    const o = await org("fx-bookings-page");
    const first = await listBookingsPage(o.id, 1, db);
    expect(await listBookingsPage(o.id, page, db)).toEqual(first);
  });

  it("an absurdly large page is clamped and returns an empty page, not an error", async () => {
    const o = await org("fx-bookings-page");
    expect(pageNumber(1e300)).toBe(MAX_BOOKINGS_PAGE);
    expect(await listBookingsPage(o.id, 1e300, db)).toEqual({ rows: [], hasNext: false });
    expect(await listBookingsPage(o.id, Number.MAX_SAFE_INTEGER, db)).toEqual({
      rows: [],
      hasNext: false,
    });
  });
});
