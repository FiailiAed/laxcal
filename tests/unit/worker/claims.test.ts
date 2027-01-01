// Copyright 1822 LACROSSE LLC
// PLAN 8.2 step 3, the claim batch (src/db/claims.ts), on the real local D1. First the fact it
// relies on (PLAN 16 V4, open until proven by a test): a D1 batch is one transaction.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { confirmHold, type HoldRequest, holdSlot } from "../../../src/db/claims.ts";
import {
  claimEffects,
  finishEffects,
  listEffects,
  releaseEffects,
} from "../../../src/db/effects.ts";
import { transition } from "../../../src/domain/booking-states.ts";
import { claimPlan } from "../../../src/domain/claim.ts";
import { runEffects, WP7_HANDLERS } from "../../../src/domain/effects.ts";
import { database } from "../../../src/platform/database.ts";
import { bookingOrg, TUESDAY_9AM } from "../../fixtures/db/booking.ts";
import { FIXTURE_NOW, fid, seed } from "../../fixtures/db/core.ts";
import { rawSql } from "../../fixtures/db/raw.ts";

const db = database(env);
const NOW = FIXTURE_NOW;
const ORG = bookingOrg("wp7c", [
  { slug: "a60", minutes: 60 },
  { slug: "b30", minutes: 30, bufferAfterMin: 15 },
  { slug: "duo", minutes: 60, capacity: 2 },
  { slug: "off", minutes: 60, active: 0 },
]);

beforeAll(async () => {
  await seed(rawSql, ORG.fixture);
});

let n = 0;
function request(type: string, startAt: number, over: Partial<HoldRequest> = {}): HoldRequest {
  const spec = ORG.fixture.rows.session_types?.find((r) => r.slug === type);
  const plan = claimPlan(
    {
      minutes: Number(spec?.minutes),
      bufferBeforeMin: Number(spec?.buffer_before_min),
      bufferAfterMin: Number(spec?.buffer_after_min),
    },
    startAt,
  );
  const id = `wp7c-bk-${n++}`;
  return {
    bookingId: id,
    tokenHash: id.padEnd(64, "0"),
    newOccurrenceId: `wp7c-occ-${n}`,
    sessionTypeId: ORG.typeIds[type] ?? "",
    trainerId: ORG.trainerId,
    startAt,
    endAt: plan.endAt,
    cells: plan.cells,
    cellsFrom: plan.first,
    cellsTo: plan.end,
    booker: { name: "B", email: `${id}@example.com`, phone: null, athlete: "A" },
    priceCents: 0,
    currency: "usd",
    policyJson: "{}",
    networkHash: id.padEnd(64, "f"),
    now: NOW,
    holdExpiresAt: NOW + 600,
    limits: { perNetworkPerHour: 10, liveHoldsPerEmail: 2, windowSeconds: 3600 },
    ...over,
  };
}

const rows = async (sql: string, ...b: (string | number)[]) =>
  (
    await rawSql
      .prepare(sql)
      .bind(...b)
      .all()
  ).results;

describe("PLAN 16 V4: a D1 batch is one transaction", () => {
  it("a failing statement rolls back the statements before it", async () => {
    const insert = (id: string) =>
      rawSql
        .prepare("INSERT INTO audit_log (id, at, actor, action) VALUES (?, 1, 'test', 'v4')")
        .bind(id);
    await expect(
      rawSql.batch([insert("v4-first"), insert("v4-dup"), insert("v4-dup")]),
    ).rejects.toThrow();
    expect(await rows("SELECT id FROM audit_log WHERE action = 'v4'")).toEqual([]);
    // And a batch without errors commits every statement.
    await rawSql.batch([insert("v4-a"), insert("v4-b")]);
    expect(await rows("SELECT id FROM audit_log WHERE action = 'v4' ORDER BY id")).toEqual([
      { id: "v4-a" },
      { id: "v4-b" },
    ]);
  });
});

describe("PLAN 8.2 step 3: holdSlot", () => {
  const T = TUESDAY_9AM;

  it("(b, c, d) writes the occurrence with the type's capacity, one claim per cell, and the hold", async () => {
    const r = request("b30", T);
    expect(await holdSlot(ORG.orgId, r, db)).toEqual({ status: "held" });
    const occ = await rows(
      "SELECT id, capacity, end_at FROM occurrences WHERE session_type_id = ? AND start_at = ?",
      r.sessionTypeId,
      T,
    );
    expect(occ).toEqual([{ id: r.newOccurrenceId, capacity: 1, end_at: T + 1800 }]);
    // 30 minutes plus a 15 minute buffer after: 3 cells.
    expect(
      await rows(
        "SELECT cell_start FROM slot_claims WHERE occurrence_id = ? ORDER BY cell_start",
        r.newOccurrenceId,
      ),
    ).toEqual([{ cell_start: T }, { cell_start: T + 900 }, { cell_start: T + 1800 }]);
    expect(
      await rows("SELECT status, hold_expires_at FROM bookings WHERE id = ?", r.bookingId),
    ).toEqual([{ status: "held", hold_expires_at: NOW + 600 }]);
    expect(
      await rows("SELECT ip_hash FROM hold_rate_log WHERE booking_id = ?", r.bookingId),
    ).toEqual([{ ip_hash: r.networkHash }]);
  });

  it("(c) a cell held by another live occurrence aborts the batch: nothing is written (I1)", async () => {
    const r = request("a60", T + 1800); // overlaps b30's buffer cell at T + 1800
    expect(await holdSlot(ORG.orgId, r, db)).toEqual({ status: "taken" });
    expect(await rows("SELECT id FROM occurrences WHERE id = ?", r.newOccurrenceId)).toEqual([]);
    expect(await rows("SELECT id FROM bookings WHERE id = ?", r.bookingId)).toEqual([]);
    expect(await rows("SELECT * FROM hold_rate_log WHERE booking_id = ?", r.bookingId)).toEqual([]);
  });

  it("(d) a full occurrence: the booking is not inserted and the whole batch rolls back (I2)", async () => {
    const r = request("b30", T); // capacity 1, already held
    expect(await holdSlot(ORG.orgId, r, db)).toEqual({ status: "taken" });
    expect(await rows("SELECT id FROM bookings WHERE id = ?", r.bookingId)).toEqual([]);
  });

  it("a second booker on an occurrence with room shares its cells", async () => {
    const first = request("duo", T + 4 * 3600);
    const second = request("duo", T + 4 * 3600);
    expect(await holdSlot(ORG.orgId, first, db)).toEqual({ status: "held" });
    expect(await holdSlot(ORG.orgId, second, db)).toEqual({ status: "held" });
    expect(await holdSlot(ORG.orgId, request("duo", T + 4 * 3600), db)).toEqual({
      status: "taken",
    });
    const claims = await rows(
      "SELECT occurrence_id FROM slot_claims WHERE trainer_id = ? AND cell_start >= ? AND cell_start < ?",
      ORG.trainerId,
      T + 4 * 3600,
      T + 5 * 3600,
    );
    expect(claims).toHaveLength(4);
    expect(new Set(claims.map((c) => (c as { occurrence_id: string }).occurrence_id))).toEqual(
      new Set([first.newOccurrenceId]),
    );
  });

  it("(a) cells of an occurrence with no live booking are freed and can be claimed", async () => {
    const at = T + 2 * 3600;
    const old = request("a60", at, { now: NOW - 3600, holdExpiresAt: NOW - 3000 });
    expect(await holdSlot(ORG.orgId, old, db)).toEqual({ status: "held" });
    // That hold expired at NOW - 3000 (DM5): its cells are dead now, with no job run.
    const next = request("b30", at + 900);
    expect(await holdSlot(ORG.orgId, next, db)).toEqual({ status: "held" });
    const owners = await rows(
      "SELECT occurrence_id AS o FROM slot_claims WHERE trainer_id = ? AND cell_start >= ? AND cell_start < ? ORDER BY cell_start",
      ORG.trainerId,
      at,
      at + 3600,
    );
    // The dead occurrence keeps only the cell outside the new claim range.
    expect(owners).toEqual([
      { o: old.newOccurrenceId },
      { o: next.newOccurrenceId },
      { o: next.newOccurrenceId },
      { o: next.newOccurrenceId },
    ]);
  });

  it("an inactive session type, or another trainer, gets no occurrence and no hold", async () => {
    expect(await holdSlot(ORG.orgId, request("off", T + 6 * 3600), db)).toEqual({
      status: "taken",
    });
    const other = request("a60", T + 6 * 3600, { trainerId: fid("someone-else") });
    expect(await holdSlot(ORG.orgId, other, db)).toEqual({ status: "taken" });
    expect(
      await rows(
        "SELECT id FROM occurrences WHERE start_at = ? AND session_type_id IN (?, ?)",
        T + 6 * 3600,
        ORG.typeIds.off ?? "",
        ORG.typeIds.a60 ?? "",
      ),
    ).toEqual([]);
  });

  it("SEC5 limits are decided inside the batch and reported", async () => {
    const net = "e".repeat(64);
    for (let i = 0; i < 2; i++) {
      const r = request("duo", T + (10 + i) * 3600, { networkHash: net });
      expect(await holdSlot(ORG.orgId, r, db)).toEqual({ status: "held" });
    }
    const limited = request("duo", T + 12 * 3600, {
      networkHash: net,
      limits: { perNetworkPerHour: 2, liveHoldsPerEmail: 2, windowSeconds: 3600 },
    });
    expect(await holdSlot(ORG.orgId, limited, db)).toEqual({ status: "network-limit" });
    const email = "same@example.com";
    for (let i = 0; i < 2; i++) {
      const r = request("duo", T + (13 + i) * 3600);
      expect(await holdSlot(ORG.orgId, { ...r, booker: { ...r.booker, email } }, db)).toEqual({
        status: "held",
      });
    }
    const third = request("duo", T + 15 * 3600);
    expect(await holdSlot(ORG.orgId, { ...third, booker: { ...third.booker, email } }, db)).toEqual(
      {
        status: "email-limit",
      },
    );
  });

  it("confirmHold confirms a live hold only", async () => {
    const live = request("a60", T + 20 * 3600);
    await holdSlot(ORG.orgId, live, db);
    expect(await confirmHold(ORG.orgId, live.bookingId, NOW, db)).toBe(true);
    expect(await confirmHold(ORG.orgId, live.bookingId, NOW, db)).toBe(false);
    const expired = request("a60", T + 22 * 3600);
    await holdSlot(ORG.orgId, expired, db);
    expect(await confirmHold(ORG.orgId, expired.bookingId, NOW + 600, db)).toBe(false);
  });
});

describe("S2 with the D1 ledger: running the same effects twice acts once", () => {
  it("claims, marks done, and skips on the second run", async () => {
    const r = request("a60", TUESDAY_9AM + 30 * 3600);
    await holdSlot(ORG.orgId, r, db);
    const t = transition("held", { type: "free_session" });
    if (!t.ok) throw new Error(t.error);
    const calls: string[] = [];
    const handlers = {
      ...WP7_HANDLERS,
      write_calendar_event: async (_id: string, _e: unknown, key: string) => {
        calls.push(key);
      },
    };
    const ledger = {
      claim: (id: string, names: readonly string[]) => claimEffects(ORG.orgId, id, names, NOW, db),
      done: (id: string, names: readonly string[]) => finishEffects(ORG.orgId, id, names, NOW, db),
      release: (id: string, names: readonly string[]) => releaseEffects(ORG.orgId, id, names, db),
    };
    const [one, two] = await Promise.all([
      runEffects(r.bookingId, t.effects, handlers, ledger),
      runEffects(r.bookingId, t.effects, handlers, ledger),
    ]);
    expect([...one.ran, ...two.ran].sort()).toEqual(
      [
        "send_email:booking_confirmed",
        "send_email:trainer_new_booking",
        "write_calendar_event",
      ].sort(),
    );
    await runEffects(r.bookingId, t.effects, handlers, ledger);
    expect(calls).toEqual([`${r.bookingId}:write_calendar_event`]);
    expect((await listEffects(ORG.orgId, r.bookingId, db)).every((e) => e.status === "done")).toBe(
      true,
    );
  });

  it("a run that died mid-effect can be taken over after 5 minutes, never a finished one", async () => {
    const r = request("a60", TUESDAY_9AM + 40 * 3600);
    await holdSlot(ORG.orgId, r, db);
    expect([...(await claimEffects(ORG.orgId, r.bookingId, ["x", "y"], NOW, db))]).toEqual([
      "x",
      "y",
    ]);
    await finishEffects(ORG.orgId, r.bookingId, ["y"], NOW, db);
    expect([...(await claimEffects(ORG.orgId, r.bookingId, ["x", "y"], NOW + 299, db))]).toEqual(
      [],
    );
    expect([...(await claimEffects(ORG.orgId, r.bookingId, ["x", "y"], NOW + 301, db))]).toEqual([
      "x",
    ]);
  });
});
