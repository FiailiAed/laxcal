// Copyright 1822 LACROSSE LLC
// AC-7.3 S2 and the review's S3: the effects runner carries out each owed effect once, in order,
// keyed by booking ID plus effect name. A fake ledger with the same rules as booking_effects
// stands in for D1 (tests/unit/worker/claims.test.ts repeats the proofs on the real D1 ledger).
import { describe, expect, it } from "vitest";
import { type Effect, transition } from "../../../src/domain/booking-states.ts";
import {
  type EffectHandlers,
  type EffectLedger,
  type OwedEffect,
  owe,
  runOwed,
  WP7_HANDLERS,
} from "../../../src/domain/effects.ts";

const STALE = 300;

/** An in-memory booking_effects: pending -> running -> done, stale running taken over. */
function fakeLedger() {
  let now = 0;
  const rows = new Map<
    string,
    { o: OwedEffect; status: "pending" | "running" | "done"; startedAt: number | null }
  >();
  const k = (id: string, n: string) => `${id}:${n}`;
  const ledger: EffectLedger = {
    async owed(id) {
      return [...rows.entries()]
        .filter(([key, r]) => key.startsWith(`${id}:`) && r.status !== "done")
        .map(([, r]) => r.o);
    },
    async claim(id, name) {
      const r = rows.get(k(id, name));
      if (!r) return null;
      const stale = r.status === "running" && (r.startedAt ?? 0) < now - STALE;
      if (r.status !== "pending" && !stale) return null;
      r.status = "running";
      r.startedAt = now;
      return now;
    },
    async done(id, name, token) {
      const r = rows.get(k(id, name));
      if (r?.status === "running" && r.startedAt === token) r.status = "done";
    },
    async release(id, name, token) {
      const r = rows.get(k(id, name));
      if (r?.status === "running" && r.startedAt === token)
        Object.assign(r, { status: "pending", startedAt: null });
    },
  };
  /** What confirmHold does in D1: the owed rows, pending, in order. */
  const write = (id: string, effects: readonly Effect[]) => {
    for (const o of owe(effects))
      if (!rows.has(k(id, o.name)))
        rows.set(k(id, o.name), { o, status: "pending", startedAt: null });
  };
  return { ledger, rows, write, setNow: (t: number) => (now = t) };
}

/** Handlers that record each call; `fail` names effect kinds that throw. */
function fakeHandlers(fail: Set<string> = new Set()) {
  const calls: { kind: string; key: string }[] = [];
  const record = async (_id: string, e: Effect, key: string) => {
    calls.push({ kind: e.kind, key });
    if (fail.has(e.kind)) throw new Error(`${e.kind} failed`);
  };
  const handlers = Object.fromEntries(
    Object.keys(WP7_HANDLERS).map((kind) => [kind, record]),
  ) as unknown as EffectHandlers;
  return { handlers, calls };
}

const effectsOf = (r: ReturnType<typeof transition>) => {
  if (!r.ok) throw new Error(r.error);
  return r.effects;
};
const CONFIRM = effectsOf(transition("held", { type: "free_session" }));
const RESCHEDULE = effectsOf(
  transition("confirmed", {
    type: "reschedule_before_cutoff",
    newStartAt: 900,
    samePrice: true,
    seq: 1,
  }),
);

describe("S2: runOwed", () => {
  it("runs each owed effect once, in order, keyed by booking ID plus effect name", async () => {
    const { ledger, rows, write } = fakeLedger();
    const { handlers, calls } = fakeHandlers();
    write("bk1", CONFIRM);
    const first = await runOwed("bk1", handlers, ledger);
    expect(first).toEqual({
      ran: [
        "write_calendar_event",
        "send_email:booking_confirmed",
        "send_email:trainer_new_booking",
      ],
      failed: [],
      left: [],
    });
    expect(calls.map((c) => c.key)).toEqual([
      "bk1:write_calendar_event",
      "bk1:send_email:booking_confirmed",
      "bk1:send_email:trainer_new_booking",
    ]);
    expect([...rows.values()].map((r) => r.status)).toEqual(["done", "done", "done"]);
    // Again, and the same transition written again: nothing acts a second time.
    write("bk1", CONFIRM);
    expect(await runOwed("bk1", handlers, ledger)).toEqual({ ran: [], failed: [], left: [] });
    expect(calls).toHaveLength(3);
  });

  it("two runs at once act once", async () => {
    const { ledger, write } = fakeLedger();
    const { handlers, calls } = fakeHandlers();
    write("bk2", CONFIRM);
    await Promise.all([runOwed("bk2", handlers, ledger), runOwed("bk2", handlers, ledger)]);
    expect(calls).toHaveLength(3);
  });

  it("a failed effect goes back to pending and the run stops; a retry runs the rest in order", async () => {
    const { ledger, rows, write } = fakeLedger();
    write("bk3", RESCHEDULE);
    const failing = fakeHandlers(new Set(["claim_new_slot"]));
    expect(await runOwed("bk3", failing.handlers, ledger)).toEqual({
      ran: [],
      failed: ["claim_new_slot#1"],
      left: ["release_old_slot#1", "update_calendar_event#1", "send_email:rescheduled#1"],
    });
    // The old slot was never released after the new claim failed.
    expect(failing.calls.map((c) => c.kind)).toEqual(["claim_new_slot"]);
    expect([...rows.values()].every((r) => r.status === "pending")).toBe(true);
    const ok = fakeHandlers();
    expect((await runOwed("bk3", ok.handlers, ledger)).ran).toEqual([
      "claim_new_slot#1",
      "release_old_slot#1",
      "update_calendar_event#1",
      "send_email:rescheduled#1",
    ]);
  });

  it("S3 crash between claim and done: another run waits, then takes over after 300 s", async () => {
    const { ledger, rows, write, setNow } = fakeLedger();
    write("bk4", CONFIRM);
    setNow(1000);
    // A run took the first effect and died before marking it done.
    expect(await ledger.claim("bk4", "write_calendar_event")).toBe(1000);
    const { handlers, calls } = fakeHandlers();
    setNow(1000 + STALE);
    // Not stale yet: the retry stops there, so nothing runs out of order.
    expect(await runOwed("bk4", handlers, ledger)).toEqual({
      ran: [],
      failed: [],
      left: [
        "write_calendar_event",
        "send_email:booking_confirmed",
        "send_email:trainer_new_booking",
      ],
    });
    setNow(1000 + STALE + 1);
    expect((await runOwed("bk4", handlers, ledger)).ran).toHaveLength(3);
    expect(calls.map((c) => c.kind)).toEqual(["write_calendar_event", "send_email", "send_email"]);
    expect([...rows.values()].every((r) => r.status === "done")).toBe(true);
  });

  it("S-B: a slow run taken over after 300 s cannot mark done or release the new owner's work", async () => {
    const { ledger, rows, write, setNow } = fakeLedger();
    write("bk7", CONFIRM);
    setNow(1000);
    const slow = await ledger.claim("bk7", "write_calendar_event");
    setNow(1301);
    const fresh = await ledger.claim("bk7", "write_calendar_event");
    expect([slow, fresh]).toEqual([1000, 1301]);
    const row = () => rows.get("bk7:write_calendar_event");
    // The slow run finishes late: neither its done nor its release touches the new run's claim.
    await ledger.done("bk7", "write_calendar_event", slow as number);
    expect(row()).toMatchObject({ status: "running", startedAt: 1301 });
    await ledger.release("bk7", "write_calendar_event", slow as number);
    expect(row()).toMatchObject({ status: "running", startedAt: 1301 });
    await ledger.done("bk7", "write_calendar_event", fresh as number);
    expect(row()?.status).toBe("done");
  });

  it("does nothing for a booking that owes nothing", async () => {
    const { ledger } = fakeLedger();
    expect(await runOwed("none", WP7_HANDLERS, ledger)).toEqual({ ran: [], failed: [], left: [] });
  });

  it("WP7's handlers do nothing and resolve (WP7 sends nothing outside LAXCAL)", async () => {
    const all: Effect[] = [
      { kind: "create_checkout", expiresInSeconds: 1800 },
      { kind: "expire_checkout" },
      { kind: "record_payment" },
      { kind: "write_calendar_event" },
      { kind: "update_calendar_event", startAt: 0, seq: 1 },
      { kind: "delete_calendar_event" },
      { kind: "send_email", template: "booking_confirmed" },
      { kind: "refund", rule: "full" },
      { kind: "claim_new_slot", startAt: 0, seq: 1 },
      { kind: "release_old_slot", startAt: 0, seq: 1 },
    ];
    const { ledger, write } = fakeLedger();
    write("bk6", all);
    expect((await runOwed("bk6", WP7_HANDLERS, ledger)).ran).toHaveLength(all.length);
    expect(Object.keys(WP7_HANDLERS).sort()).toEqual(all.map((e) => e.kind).sort());
  });
});
