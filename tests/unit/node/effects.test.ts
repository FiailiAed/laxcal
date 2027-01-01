// Copyright 1822 LACROSSE LLC
// AC-7.3 S2: the effects runner runs each effect once per booking ID plus effect name. Fakes that
// record calls stand in for the providers and the D1 ledger (tests/unit/worker/booking-effects
// repeats the idempotency proof with the real D1 ledger).
import { describe, expect, it } from "vitest";
import { type Effect, transition } from "../../../src/domain/booking-states.ts";
import {
  type EffectHandlers,
  type EffectLedger,
  runEffects,
  WP7_HANDLERS,
} from "../../../src/domain/effects.ts";

/** An in-memory ledger with the same rules as booking_effects. */
function fakeLedger() {
  const rows = new Map<string, "running" | "done">();
  const k = (id: string, n: string) => `${id}:${n}`;
  const ledger: EffectLedger = {
    async claim(id, names) {
      const owned = new Set<string>();
      for (const n of names) {
        if (!rows.has(k(id, n))) {
          rows.set(k(id, n), "running");
          owned.add(n);
        }
      }
      return owned;
    },
    async done(id, names) {
      for (const n of names) rows.set(k(id, n), "done");
    },
    async release(id, names) {
      for (const n of names) rows.delete(k(id, n));
    },
  };
  return { ledger, rows };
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

const confirmEffects = (() => {
  const r = transition("held", { type: "free_session" });
  if (!r.ok) throw new Error(r.error);
  return r.effects;
})();

describe("S2: runEffects", () => {
  it("runs each effect once, keyed by booking ID plus effect name", async () => {
    const { ledger, rows } = fakeLedger();
    const { handlers, calls } = fakeHandlers();
    const first = await runEffects("bk1", confirmEffects, handlers, ledger);
    expect(first.ran).toEqual([
      "write_calendar_event",
      "send_email:booking_confirmed",
      "send_email:trainer_new_booking",
    ]);
    expect(calls.map((c) => c.key)).toEqual([
      "bk1:write_calendar_event",
      "bk1:send_email:booking_confirmed",
      "bk1:send_email:trainer_new_booking",
    ]);
    expect([...rows.values()]).toEqual(["done", "done", "done"]);

    // The same effects again: nothing acts a second time.
    const second = await runEffects("bk1", confirmEffects, handlers, ledger);
    expect(second).toEqual({ ran: [], skipped: first.ran, failed: [] });
    expect(calls).toHaveLength(3);

    // Another booking has its own keys.
    await runEffects("bk2", confirmEffects, handlers, ledger);
    expect(calls).toHaveLength(6);
  });

  it("two runs at once act once", async () => {
    const { ledger } = fakeLedger();
    const { handlers, calls } = fakeHandlers();
    await Promise.all([
      runEffects("bk3", confirmEffects, handlers, ledger),
      runEffects("bk3", confirmEffects, handlers, ledger),
    ]);
    expect(calls).toHaveLength(3);
  });

  it("a failed effect and every later one are released unrun, and a retry runs them in order", async () => {
    const { ledger, rows } = fakeLedger();
    const failing = fakeHandlers(new Set(["claim_new_slot"]));
    const r = transition("confirmed", {
      type: "reschedule_before_cutoff",
      newStartAt: 900,
      samePrice: true,
    });
    if (!r.ok) throw new Error(r.error);
    const first = await runEffects("bk4", r.effects, failing.handlers, ledger);
    expect(first.ran).toEqual([]);
    expect(first.failed).toEqual([
      "claim_new_slot@900",
      "release_old_slot@900",
      "update_calendar_event@900",
      "send_email:rescheduled",
    ]);
    // The old slot was never released after the new claim failed.
    expect(failing.calls.map((c) => c.kind)).toEqual(["claim_new_slot"]);
    expect(rows.size).toBe(0);

    const ok = fakeHandlers();
    const retry = await runEffects("bk4", r.effects, ok.handlers, ledger);
    expect(retry.ran).toEqual(first.failed);
    expect(ok.calls.map((c) => c.kind)).toEqual([
      "claim_new_slot",
      "release_old_slot",
      "update_calendar_event",
      "send_email",
    ]);
  });

  it("does nothing, not even a ledger call, for no effects", async () => {
    const ledger: EffectLedger = {
      claim: () => Promise.reject(new Error("no call expected")),
      done: () => Promise.reject(new Error("no call expected")),
      release: () => Promise.reject(new Error("no call expected")),
    };
    expect(await runEffects("bk5", [], WP7_HANDLERS, ledger)).toEqual({
      ran: [],
      skipped: [],
      failed: [],
    });
  });

  it("WP7's handlers do nothing and resolve (WP7 sends nothing outside LAXCAL)", async () => {
    const all: Effect[] = [
      { kind: "create_checkout", expiresInSeconds: 1800 },
      { kind: "expire_checkout" },
      { kind: "record_payment" },
      { kind: "write_calendar_event" },
      { kind: "update_calendar_event", startAt: 0 },
      { kind: "delete_calendar_event" },
      { kind: "send_email", template: "booking_confirmed" },
      { kind: "refund", rule: "full" },
      { kind: "claim_new_slot", startAt: 0 },
      { kind: "release_old_slot", startAt: 0 },
    ];
    const { ledger } = fakeLedger();
    const res = await runEffects("bk6", all, WP7_HANDLERS, ledger);
    expect(res.ran).toHaveLength(all.length);
    expect(Object.keys(WP7_HANDLERS).sort()).toEqual(all.map((e) => e.kind).sort());
  });
});
