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
import * as health from "../../../src/db/health.ts";
import * as occurrences from "../../../src/db/occurrences.ts";
import * as organizations from "../../../src/db/organizations.ts";
import * as sessionTypes from "../../../src/db/session-types.ts";
import * as sessions from "../../../src/db/sessions.ts";
import * as users from "../../../src/db/users.ts";
import { database } from "../../../src/platform/database.ts";
import { DAY, FIXTURE_NOW, seed } from "../../fixtures/db/core.ts";
import { isolationFixture, SESSION_SLUG, SHARED_TRAINER } from "../../fixtures/db/isolation.ts";
import { rawSql } from "../../fixtures/db/raw.ts";

const db = database(env);
const { a, b, fixture } = isolationFixture();
const NOW = FIXTURE_NOW;
const FROM = FIXTURE_NOW;
const TO = FIXTURE_NOW + 7 * DAY;
const PAGE = { limit: 20, offset: 0 };
let n = 0;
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
  "occurrences.listOccurrenceSeats": {
    own: () => occurrences.listOccurrenceSeats(a.orgId, a.sessionTypeId, FROM, TO, NOW, db),
    cross: () => occurrences.listOccurrenceSeats(a.orgId, b.sessionTypeId, FROM, TO, NOW, db),
  },
  "occurrences.listLiveClaims": {
    own: () => occurrences.listLiveClaims(a.orgId, a.ownerId, FROM, TO, NOW, db),
    cross: () => occurrences.listLiveClaims(a.orgId, b.ownerId, FROM, TO, NOW, db),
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
  health,
  occurrences,
  organizations,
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
