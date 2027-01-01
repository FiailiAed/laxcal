// Copyright 1822 LACROSSE LLC
// AC-3.3: a query with org A's id never returns org B's rows. Two organizations are seeded with a
// twin row in every table (tests/fixtures/db/isolation.ts). Every org-scoped function in src/db is
// called (1) with A's own arguments, where it must return A's data and nothing of B, and (2) with
// A's orgId but B's resource ids, where it must return nothing. A new scoped function fails the
// "every scoped function is covered" case until a row is added here.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import * as admin from "../../../src/db/admin.ts";
import * as availability from "../../../src/db/availability.ts";
import * as bookings from "../../../src/db/bookings.ts";
import * as claims from "../../../src/db/claims.ts";
import * as effects from "../../../src/db/effects.ts";
import * as health from "../../../src/db/health.ts";
import * as occurrences from "../../../src/db/occurrences.ts";
import * as organizations from "../../../src/db/organizations.ts";
import * as publicPages from "../../../src/db/public.ts";
import * as sessionTypes from "../../../src/db/session-types.ts";
import * as sessions from "../../../src/db/sessions.ts";
import * as users from "../../../src/db/users.ts";
import { database } from "../../../src/platform/database.ts";
import { DAY, FIXTURE_NOW, fid, seed } from "../../fixtures/db/core.ts";
import { isolationFixture, SESSION_SLUG, SHARED_TRAINER } from "../../fixtures/db/isolation.ts";
import { rawSql } from "../../fixtures/db/raw.ts";

const db = database(env);
const { a, b, fixture } = isolationFixture();
const NOW = FIXTURE_NOW;
const FROM = FIXTURE_NOW;
const TO = FIXTURE_NOW + 7 * DAY;
const PAGE = { limit: 20, offset: 0 };
let n = 0;
const isoId = (k: "a" | "b", what: string) => fid(`iso:${k}:${what}`);
const nid = () => `isotest${n++}`;

beforeAll(async () => {
  await seed(rawSql, fixture);
});

type Case = {
  /** Called with org A's own arguments: must return A's data, never B's. */
  own: () => Promise<unknown>;
  /** Called with org A's id and org B's resource ids: must return nothing. */
  cross: () => Promise<unknown>;
};

const CASES: Record<string, Case> = {
  "organizations.getOrganization": {
    own: () => organizations.getOrganization(a.orgId, db),
    cross: async () => null, // the orgId is the only argument
  },
  "users.getRole": {
    own: () => users.getRole(a.orgId, a.ownerId, db),
    cross: () => users.getRole(a.orgId, b.ownerId, db),
  },
  "users.listMembers": {
    own: () => users.listMembers(a.orgId, PAGE, db),
    cross: async () => [],
  },
  "users.addMembership": {
    own: async () => {
      const id = nid();
      await users.createUser(
        { id, googleSub: id, email: `${id}@example.com`, name: null, createdAt: NOW },
        db,
      );
      await users.addMembership(a.orgId, id, "trainer", NOW, db);
      return users.getRole(a.orgId, id, db);
    },
    cross: async () => null, // writes only the orgId it is given
  },
  "sessionTypes.listLocations": {
    own: () => sessionTypes.listLocations(a.orgId, PAGE, db),
    cross: async () => [],
  },
  "sessionTypes.getLocation": {
    own: () => sessionTypes.getLocation(a.orgId, a.locationId, db),
    cross: () => sessionTypes.getLocation(a.orgId, b.locationId, db),
  },
  "sessionTypes.createLocation": {
    own: async () => {
      const id = nid();
      await sessionTypes.createLocation(
        a.orgId,
        { id, name: "New", address: null, createdAt: NOW },
        db,
      );
      return sessionTypes.getLocation(a.orgId, id, db);
    },
    cross: async () => null,
  },
  "sessionTypes.listActiveSessionTypes": {
    own: () => sessionTypes.listActiveSessionTypes(a.orgId, db),
    cross: async () => [],
  },
  "sessionTypes.listSessionTypes": {
    own: () => sessionTypes.listSessionTypes(a.orgId, PAGE, db),
    cross: async () => [],
  },
  "sessionTypes.getSessionTypeBySlug": {
    own: () => sessionTypes.getSessionTypeBySlug(a.orgId, SESSION_SLUG, db),
    cross: () => sessionTypes.getSessionTypeBySlug(a.orgId, "no-such-slug", db),
  },
  "sessionTypes.getSessionType": {
    own: () => sessionTypes.getSessionType(a.orgId, a.sessionTypeId, db),
    cross: () => sessionTypes.getSessionType(a.orgId, b.sessionTypeId, db),
  },
  "sessionTypes.createSessionType": {
    own: async () => {
      const ok = await sessionTypes.createSessionType(
        a.orgId,
        newSessionType(a.ownerId, a.locationId),
        db,
      );
      return ok || null;
    },
    cross: async () => {
      // B's trainer, or B's location, cannot be used in A.
      const t = await sessionTypes.createSessionType(a.orgId, newSessionType(b.ownerId, null), db);
      const l = await sessionTypes.createSessionType(
        a.orgId,
        newSessionType(a.ownerId, b.locationId),
        db,
      );
      return t || l || null;
    },
  },
  "availability.listRules": {
    own: () => availability.listRules(a.orgId, a.ownerId, db),
    cross: () => availability.listRules(a.orgId, b.ownerId, db),
  },
  "availability.listOverrides": {
    own: () => availability.listOverrides(a.orgId, a.ownerId, "2030-01-01", "2030-12-31", db),
    cross: () => availability.listOverrides(a.orgId, b.ownerId, "2030-01-01", "2030-12-31", db),
  },
  "availability.listBusyIntervals": {
    own: () => availability.listBusyIntervals(a.orgId, a.ownerId, FROM, TO, db),
    cross: () => availability.listBusyIntervals(a.orgId, b.ownerId, FROM, TO, db),
  },
  "availability.listOwnBusyBlocks": {
    own: () => availability.listOwnBusyBlocks(a.orgId, a.ownerId, a.ownerId, FROM, TO, db),
    cross: () => availability.listOwnBusyBlocks(a.orgId, b.ownerId, b.ownerId, FROM, TO, db),
  },
  "availability.createRule": {
    own: async () => (await availability.createRule(a.orgId, a.ownerId, rule(), db)) || null,
    cross: async () => (await availability.createRule(a.orgId, b.ownerId, rule(), db)) || null,
  },
  "availability.createOverride": {
    own: async () =>
      (await availability.createOverride(a.orgId, a.ownerId, override(), db)) || null,
    cross: async () =>
      (await availability.createOverride(a.orgId, b.ownerId, override(), db)) || null,
  },
  "sessionTypes.updateLocation": {
    own: async () =>
      (await sessionTypes.updateLocation(
        a.orgId,
        a.locationId,
        { name: `Iso a field`, address: null },
        db,
      )) || null,
    cross: async () =>
      (await sessionTypes.updateLocation(
        a.orgId,
        b.locationId,
        { name: "taken over", address: null },
        db,
      )) || null,
  },
  "sessionTypes.deleteLocation": {
    own: async () => {
      const id = nid();
      await sessionTypes.createLocation(
        a.orgId,
        { id, name: "Spare", address: null, createdAt: NOW },
        db,
      );
      return (await sessionTypes.deleteLocation(a.orgId, id, db)) || null;
    },
    cross: async () => (await sessionTypes.deleteLocation(a.orgId, b.locationId, db)) || null,
  },
  "sessionTypes.listLocationUsers": {
    own: () => sessionTypes.listLocationUsers(a.orgId, a.locationId, db),
    cross: () => sessionTypes.listLocationUsers(a.orgId, b.locationId, db),
  },
  "sessionTypes.getSessionsPage": {
    own: async () =>
      (await sessionTypes.getSessionsPage(a.orgId, a.ownerId, PAGE, db)).sessionTypes,
    // A's org with B's trainer: no session types.
    cross: async () =>
      (await sessionTypes.getSessionsPage(a.orgId, b.ownerId, PAGE, db)).sessionTypes,
  },
  "sessionTypes.getSessionTypeForEdit": {
    own: async () =>
      (await sessionTypes.getSessionTypeForEdit(a.orgId, a.ownerId, a.sessionTypeId, db))
        .sessionType,
    cross: async () =>
      (await sessionTypes.getSessionTypeForEdit(a.orgId, a.ownerId, b.sessionTypeId, db))
        .sessionType,
  },
  "sessionTypes.updateSessionType": {
    own: async () =>
      (await sessionTypes.updateSessionType(
        a.orgId,
        a.ownerId,
        a.sessionTypeId,
        { ...newSessionType(a.ownerId, a.locationId), slug: SESSION_SLUG, name: "Iso a private" },
        db,
      )) || null,
    cross: async () => {
      // B's row, B's location on A's row, and a colleague's row in A.
      const change = (location: string | null) => newSessionType(a.ownerId, location);
      const theirs = await sessionTypes.updateSessionType(
        a.orgId,
        a.ownerId,
        b.sessionTypeId,
        change(null),
        db,
      );
      const theirPlace = await sessionTypes.updateSessionType(
        a.orgId,
        a.ownerId,
        a.sessionTypeId,
        change(b.locationId),
        db,
      );
      const colleague = await sessionTypes.updateSessionType(
        a.orgId,
        a.ownerId,
        a.sharedSessionTypeId,
        change(null),
        db,
      );
      return theirs || theirPlace || colleague || null;
    },
  },
  "sessionTypes.setSessionTypeActive": {
    own: async () =>
      (await sessionTypes.setSessionTypeActive(a.orgId, a.ownerId, a.sessionTypeId, 1, db)) || null,
    cross: async () =>
      (await sessionTypes.setSessionTypeActive(a.orgId, a.ownerId, b.sessionTypeId, 0, db)) || null,
  },
  "availability.getHoursPage": {
    own: () => availability.getHoursPage(a.orgId, a.ownerId, "2030-01-01", "2030-01-01", PAGE, db),
    cross: async () => {
      const got = await availability.getHoursPage(
        a.orgId,
        b.ownerId,
        "2030-01-01",
        "2030-01-01",
        PAGE,
        db,
      );
      return [...got.rules, ...got.overrides];
    },
  },
  "availability.getRule": {
    own: () => availability.getRule(a.orgId, a.ownerId, isoId("a", "rule"), db),
    cross: () => availability.getRule(a.orgId, a.ownerId, isoId("b", "rule"), db),
  },
  "availability.getOverride": {
    own: () => availability.getOverride(a.orgId, a.ownerId, isoId("a", "ovr"), db),
    cross: () => availability.getOverride(a.orgId, a.ownerId, isoId("b", "ovr"), db),
  },
  "availability.updateRule": {
    own: async () => {
      const r = rule();
      await availability.createRule(a.orgId, a.ownerId, r, db);
      return (await availability.updateRule(a.orgId, a.ownerId, r, db)) || null;
    },
    cross: async () => {
      const theirs = { ...rule(), id: isoId("b", "rule") };
      const x = await availability.updateRule(a.orgId, a.ownerId, theirs, db);
      const y = await availability.updateRule(a.orgId, b.ownerId, theirs, db);
      return x || y || null;
    },
  },
  "availability.endRule": {
    own: async () => {
      const r = rule();
      await availability.createRule(a.orgId, a.ownerId, r, db);
      return (await availability.endRule(a.orgId, a.ownerId, r.id, "2030-01-06", db)) || null;
    },
    cross: async () => {
      const id = isoId("b", "rule");
      const x = await availability.endRule(a.orgId, a.ownerId, id, "2030-01-06", db);
      const y = await availability.endRule(a.orgId, b.ownerId, id, "2030-01-06", db);
      return x || y || null;
    },
  },
  "availability.updateOverride": {
    own: async () => {
      const o = override();
      await availability.createOverride(a.orgId, a.ownerId, o, db);
      return (await availability.updateOverride(a.orgId, a.ownerId, o, db)) || null;
    },
    cross: async () => {
      const theirs = { ...override(), id: isoId("b", "ovr") };
      const x = await availability.updateOverride(a.orgId, a.ownerId, theirs, db);
      const y = await availability.updateOverride(a.orgId, b.ownerId, theirs, db);
      return x || y || null;
    },
  },
  "availability.deleteOverride": {
    own: async () => {
      const o = override();
      await availability.createOverride(a.orgId, a.ownerId, o, db);
      return (await availability.deleteOverride(a.orgId, a.ownerId, o.id, db)) || null;
    },
    cross: async () => {
      const id = isoId("b", "ovr");
      const x = await availability.deleteOverride(a.orgId, a.ownerId, id, db);
      const y = await availability.deleteOverride(a.orgId, b.ownerId, id, db);
      return x || y || null;
    },
  },
  "occurrences.listOccurrenceSeats": {
    own: () => occurrences.listOccurrenceSeats(a.orgId, a.sessionTypeId, FROM, TO, NOW, db),
    cross: () => occurrences.listOccurrenceSeats(a.orgId, b.sessionTypeId, FROM, TO, NOW, db),
  },
  "occurrences.listLiveClaims": {
    own: () => occurrences.listLiveClaims(a.orgId, a.ownerId, FROM, TO, NOW, db),
    cross: () => occurrences.listLiveClaims(a.orgId, b.ownerId, FROM, TO, NOW, db),
  },
  // WP7: the public booking flow.
  "publicPages.listBookableTypes": {
    own: async () => (await publicPages.listBookableTypes(a.orgId, 1, db)).rows,
    cross: async () => [], // the orgId is the only key
  },
  "publicPages.loadEngineRows": {
    own: async () => flatRows(await publicPages.loadEngineRows(a.orgId, engineQuery(a), db)),
    cross: async () => [
      // B's trainer and B's session type, asked for under A.
      ...flatRows(await publicPages.loadEngineRows(a.orgId, engineQuery(b), db)),
      // A's trainer with B's session type: no seats of B's type.
      ...(
        await publicPages.loadEngineRows(
          a.orgId,
          { ...engineQuery(a), sessionTypeId: b.sessionTypeId },
          db,
        )
      ).seats,
    ],
  },
  "claims.holdSlot": {
    own: async () => {
      const r = await claims.holdSlot(a.orgId, holdRequest(a.sessionTypeId, a.ownerId), db);
      return r.status === "held" ? r : null;
    },
    cross: async () => {
      // B's session type (with B's trainer, or A's) cannot be booked under A: nothing is written.
      const x = await claims.holdSlot(a.orgId, holdRequest(b.sessionTypeId, b.ownerId), db);
      const y = await claims.holdSlot(a.orgId, holdRequest(b.sessionTypeId, a.ownerId), db);
      return x.status === "held" || y.status === "held" ? "held" : null;
    },
  },
  "claims.confirmHold": {
    own: async () => {
      const req = holdRequest(a.sessionTypeId, a.ownerId);
      await claims.holdSlot(a.orgId, req, db);
      return (await claims.confirmHold(a.orgId, req.bookingId, NOW, [], db)) || null;
    },
    cross: async () =>
      (await claims.confirmHold(a.orgId, isoId("b", "bk-held"), NOW, [], db)) || null,
  },
  "effects.listOwedEffects": {
    own: async () => {
      await oweRaw(aBooking);
      return effects.listOwedEffects(a.orgId, aBooking, db);
    },
    cross: async () => {
      await oweRaw(bBooking);
      return effects.listOwedEffects(a.orgId, bBooking, db);
    },
  },
  "effects.claimEffect": {
    own: async () =>
      (await effects.claimEffect(a.orgId, aBooking, await oweRaw(aBooking), NOW, db)) ?? null,
    cross: async () =>
      (await effects.claimEffect(a.orgId, bBooking, await oweRaw(bBooking), NOW, db)) ?? null,
  },
  "effects.finishEffect": {
    own: async () => {
      const name = await oweRaw(aBooking);
      const token = (await effects.claimEffect(a.orgId, aBooking, name, NOW, db)) ?? -1;
      await effects.finishEffect(a.orgId, aBooking, name, token, NOW, db);
      return (await effects.listEffects(a.orgId, aBooking, db)).filter(
        (e) => e.effect === name && e.status === "done",
      );
    },
    cross: async () => {
      const name = await oweRaw(bBooking);
      const token = (await effects.claimEffect(b.orgId, bBooking, name, NOW, db)) ?? -1;
      await effects.finishEffect(a.orgId, bBooking, name, token, NOW, db);
      return (await effects.listEffects(b.orgId, bBooking, db)).filter(
        (e) => e.effect === name && e.status === "done",
      );
    },
  },
  "effects.releaseEffect": {
    own: async () => {
      const name = await oweRaw(aBooking);
      const token = (await effects.claimEffect(a.orgId, aBooking, name, NOW, db)) ?? -1;
      await effects.releaseEffect(a.orgId, aBooking, name, token, db);
      return (await effects.listEffects(a.orgId, aBooking, db)).filter(
        (e) => e.effect === name && e.status === "pending",
      );
    },
    cross: async () => {
      const name = await oweRaw(bBooking);
      const token = (await effects.claimEffect(b.orgId, bBooking, name, NOW, db)) ?? -1;
      await effects.releaseEffect(a.orgId, bBooking, name, token, db);
      return (await effects.listEffects(b.orgId, bBooking, db)).filter(
        (e) => e.effect === name && e.status === "pending",
      );
    },
  },
  "effects.listEffects": {
    own: async () => {
      await oweRaw(aBooking);
      return effects.listEffects(a.orgId, aBooking, db);
    },
    cross: async () => {
      await oweRaw(bBooking);
      return effects.listEffects(a.orgId, bBooking, db);
    },
  },
  "effects.listBookingsOwingEffects": {
    own: async () => {
      await oweRaw(aBooking);
      return effects.listBookingsOwingEffects(a.orgId, NOW, 100, db);
    },
    cross: async () => {
      await oweRaw(bBooking);
      return (await effects.listBookingsOwingEffects(a.orgId, NOW, 100, db)).filter(
        (id) => id === bBooking,
      );
    },
  },
  "bookings.listBookingsPage": {
    own: async () => (await bookings.listBookingsPage(a.orgId, 1, db)).rows,
    cross: async () => [],
  },
  "bookings.listWeekBookings": {
    own: () => bookings.listWeekBookings(a.orgId, a.ownerId, FROM, TO, NOW, db),
    cross: () => bookings.listWeekBookings(a.orgId, b.ownerId, FROM, TO, NOW, db),
  },
};

const aBooking = isoId("a", "bk-confirmed");

/** A pending ledger row on a booking, written directly; returns the effect name. */
async function oweRaw(bookingId: string): Promise<string> {
  const name = nid();
  await rawSql
    .prepare(
      `INSERT INTO booking_effects (booking_id, effect, seq, effect_json, status, created_at)
       VALUES (?1, ?2, (SELECT COALESCE(MAX(seq) + 1, 0) FROM booking_effects WHERE booking_id = ?1),
       '{"kind":"write_calendar_event"}', 'pending', ?3)`,
    )
    .bind(bookingId, name, NOW)
    .run();
  return name;
}
const bBooking = isoId("b", "bk-confirmed");

function engineQuery(org: typeof a) {
  return {
    trainerId: org.ownerId,
    sessionTypeId: org.sessionTypeId,
    fromAt: FROM,
    toAt: TO,
    fromDate: "2030-01-01",
    toDate: "2030-12-31",
    now: NOW,
  };
}

function flatRows(r: publicPages.EngineRows): unknown[] {
  return [
    ...r.rules,
    ...r.overrides,
    ...r.busy,
    ...r.seats,
    ...r.claims,
    ...(r.calendar ? [r.calendar] : []),
  ];
}

/** A hold on a free quarter hour far from the fixture's rows (each call takes the next one). */
let holdAt = FIXTURE_NOW + 20 * DAY;
function holdRequest(sessionTypeId: string, trainerId: string): claims.HoldRequest {
  holdAt += 3600;
  const id = nid();
  return {
    bookingId: id,
    tokenHash: id.padEnd(64, "0"),
    newOccurrenceId: nid(),
    sessionTypeId,
    trainerId,
    startAt: holdAt,
    endAt: holdAt + 3600,
    cells: [0, 1, 2, 3].map((c) => holdAt + c * 900),
    cellsFrom: holdAt,
    cellsTo: holdAt + 3600,
    booker: { name: "Iso hold", email: `${id}@example.com`, phone: null, athlete: "Iso" },
    priceCents: 0,
    currency: "usd",
    policyJson: "{}",
    networkHash: id.padEnd(64, "f"),
    wideNetworkHash: id.padEnd(64, "e"),
    now: NOW,
    holdExpiresAt: NOW + 600,
    limits: {
      perNetworkPerHour: 10,
      perWideNetworkPerHour: 30,
      liveHoldsPerEmail: 2,
      upcomingPerEmail: 100,
      windowSeconds: 3600,
    },
  };
}

function newSessionType(trainerId: string, locationId: string | null) {
  return {
    id: nid(),
    trainerId,
    slug: nid(),
    name: "New",
    minutes: 60,
    priceCents: 0,
    currency: "usd",
    capacity: 1,
    locationId,
    bufferBeforeMin: 0,
    bufferAfterMin: 0,
    minNoticeHours: 12,
    maxDaysAhead: 60,
    active: 1,
    createdAt: NOW,
  };
}
const rule = () => ({
  id: nid(),
  weekday: 2,
  startLocal: "09:00",
  endLocal: "10:00",
  tz: "UTC",
  validFrom: null,
  validTo: null,
  createdAt: NOW,
});
const override = () => ({
  id: nid(),
  localDate: "2030-02-01",
  startLocal: "09:00",
  endLocal: "10:00",
  kind: "open" as const,
  createdAt: NOW,
});

const MODULES = {
  admin,
  availability,
  bookings,
  claims,
  effects,
  health,
  occurrences,
  organizations,
  publicPages,
  sessions,
  sessionTypes,
  users,
};

/** Fails when the value mentions any row, name or email that belongs to `org` alone. */
function expectNothingOf(org: typeof b, value: unknown) {
  const text = JSON.stringify(value) ?? "";
  for (const id of org.ownIds) expect(text, `leaked ${id}`).not.toContain(id);
  expect(text).not.toContain(`Iso ${org.key}`);
  expect(text).not.toContain(`booker-${org.key}@`);
}

const isEmpty = (v: unknown) => v === null || v === false || (Array.isArray(v) && v.length === 0);

describe("AC-3.3: org A never sees org B", () => {
  it("every org-scoped function in src/db is covered", () => {
    const scoped: string[] = [];
    for (const [mod, m] of Object.entries(MODULES)) {
      const unscoped = new Set<string>(m.UNSCOPED);
      for (const [name, v] of Object.entries(m)) {
        if (typeof v === "function" && !unscoped.has(name) && name !== "live")
          scoped.push(`${mod}.${name}`);
      }
    }
    expect(Object.keys(CASES).sort()).toEqual(scoped.sort());
  });

  it("the fixture has a row for each organization in every table with org_id", async () => {
    for (const t of ["memberships", "locations", "session_types", "bookings", "events"]) {
      for (const org of [a, b]) {
        const row = await rawSql
          .prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE org_id = ?`)
          .bind(org.orgId)
          .first<{ n: number }>();
        expect(row?.n, `${t} ${org.orgId}`).toBeGreaterThan(0);
      }
    }
  });

  it.each(Object.entries(CASES))(
    "%s with A's arguments returns A's rows only",
    async (_name, c) => {
      const got = await c.own();
      expect(isEmpty(got), "own call must return data, or the test proves nothing").toBe(false);
      expectNothingOf(b, got);
    },
  );

  it.each(Object.entries(CASES))(
    "%s with A's orgId and B's ids returns nothing",
    async (_name, c) => {
      expect(isEmpty(await c.cross())).toBe(true);
    },
  );

  it("org B's rows are unchanged after every cross-organization write above", async () => {
    // Runs after the cases: cross calls include every update, end and delete with B's ids.
    const row = (sql: string, id: string) => rawSql.prepare(sql).bind(id).first();
    expect(await row("SELECT name FROM locations WHERE id = ?", b.locationId)).toEqual({
      name: "Iso b field",
    });
    expect(
      await row("SELECT name, active FROM session_types WHERE id = ?", b.sessionTypeId),
    ).toEqual({ name: `Iso b ${SESSION_SLUG}`, active: 1 });
    expect(
      await row(
        "SELECT weekday, start_local, valid_to FROM availability_rules WHERE id = ?",
        isoId("b", "rule"),
      ),
    ).toEqual({ weekday: 1, start_local: "09:00", valid_to: null });
    expect(
      await row("SELECT kind FROM availability_overrides WHERE id = ?", isoId("b", "ovr")),
    ).toEqual({ kind: "closed" });
  });

  it("the shared trainer's bookings stay in their own organization", async () => {
    const weekA = await bookings.listWeekBookings(a.orgId, SHARED_TRAINER, FROM, TO, NOW, db);
    const weekB = await bookings.listWeekBookings(b.orgId, SHARED_TRAINER, FROM, TO, NOW, db);
    expect(weekA).toHaveLength(1);
    expect(weekB).toHaveLength(1);
    expectNothingOf(b, weekA);
    expectNothingOf(a, weekB);
  });

  it("claims are trainer-wide on purpose: B's claim on the shared trainer blocks A (I1)", async () => {
    const claims = await occurrences.listLiveClaims(a.orgId, SHARED_TRAINER, FROM, TO, NOW, db);
    // Four cells from each organization's occurrence; only ids and times, no booking data.
    expect(claims).toHaveLength(8);
    expect(Object.keys(claims[0] ?? {}).sort()).toEqual([
      "cellStart",
      "occurrenceId",
      "sessionTypeId",
      "startAt",
    ]);
  });

  it("the trainer's own hours and busy time are the same in each of their organizations", async () => {
    // Not organization data: a member gets them, a non-member gets nothing (covered above).
    expect(await availability.listRules(a.orgId, SHARED_TRAINER, db)).toEqual(
      await availability.listRules(b.orgId, SHARED_TRAINER, db),
    );
  });

  it("DM5: seats and claims count a hold only until it expires, with no job run", async () => {
    // Org A's occurrence: one confirmed, one held until NOW + 600, one cancelled.
    const at = async (now: number) => ({
      seats: (await occurrences.listOccurrenceSeats(a.orgId, a.sessionTypeId, FROM, TO, now, db))[0]
        ?.liveSeats,
      week: (await bookings.listWeekBookings(a.orgId, a.ownerId, FROM, TO, now, db))
        .map((r) => r.status)
        .sort(),
    });
    expect(await at(NOW)).toEqual({ seats: 2, week: ["confirmed", "held"] });
    expect(await at(NOW + 600)).toEqual({ seats: 1, week: ["confirmed"] });
  });

  it("WP7 perf: the one-batch booker loaders resolve by slug and return only that organization", async () => {
    const range = {
      fromAt: FROM,
      toAt: TO,
      fromDate: "2030-01-01",
      toDate: "2030-12-31",
      now: NOW,
    };
    const pageA = await publicPages.loadOrgPage("iso-a", 1, db);
    expect(pageA.org?.id).toBe(a.orgId);
    expect(pageA.rows.length).toBeGreaterThan(0);
    expectNothingOf(b, pageA);
    const bookerA = await publicPages.loadBookerPage("iso-a", SESSION_SLUG, range, db);
    expect(bookerA.sessionType?.id).toBe(a.sessionTypeId);
    expect(bookerA.rows.seats.length).toBeGreaterThan(0);
    expectNothingOf(b, bookerA);
    // An unknown organization slug yields nothing at all, not another organization's rows.
    const none = await publicPages.loadBookerPage("iso-none", SESSION_SLUG, range, db);
    expect(none.org).toBeNull();
    expect(none.sessionType).toBeNull();
    expect(Object.values(none.rows).flat().filter(Boolean)).toEqual([]);
    expect((await publicPages.loadOrgPage("iso-none", 1, db)).rows).toEqual([]);
  });

  it("DM4: busy block titles only for the signed-in trainer", async () => {
    expect(
      await availability.listOwnBusyBlocks(a.orgId, a.ownerId, a.ownerId, FROM, TO, db),
    ).toHaveLength(1);
    // A different signed-in user (here the shared trainer, a member of A) gets nothing.
    expect(
      await availability.listOwnBusyBlocks(a.orgId, a.ownerId, SHARED_TRAINER, FROM, TO, db),
    ).toEqual([]);
  });
});
