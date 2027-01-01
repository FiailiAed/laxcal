// Copyright 1822 LACROSSE LLC
// AC-7.3: PLAN 8.3 as a pure function (S1). One test per table row, and every (state, event) pair
// that is not in the table returns an error.
import { describe, expect, it } from "vitest";
import {
  CHECKOUT_EXPIRES_SECONDS,
  EVENT_TYPES,
  type Event,
  type EventType,
  effectName,
  STATES,
  type State,
  transition,
} from "../../../src/domain/booking-states.ts";

/** One event of each type, with typical payloads. */
const EVENTS: Record<EventType, Event> = {
  claim_succeeded: { type: "claim_succeeded", paid: true },
  free_session: { type: "free_session" },
  checkout_completed: { type: "checkout_completed" },
  hold_expired: { type: "hold_expired", paid: true },
  late_checkout_claim_succeeded: { type: "late_checkout_claim_succeeded" },
  late_checkout_claim_failed: { type: "late_checkout_claim_failed" },
  booker_cancel_before_cutoff: { type: "booker_cancel_before_cutoff", refundCents: 2500 },
  booker_cancel_after_cutoff: { type: "booker_cancel_after_cutoff" },
  trainer_cancel: { type: "trainer_cancel", paidCents: 2500 },
  reschedule_before_cutoff: {
    type: "reschedule_before_cutoff",
    newStartAt: 1_894_021_200,
    samePrice: true,
    seq: 1,
  },
};

/** The 8.3 table: from state and event type. */
const TABLE: [State, EventType][] = [
  ["none", "claim_succeeded"],
  ["held", "free_session"],
  ["held", "checkout_completed"],
  ["held", "hold_expired"],
  ["expired", "late_checkout_claim_succeeded"],
  ["expired", "late_checkout_claim_failed"],
  ["confirmed", "booker_cancel_before_cutoff"],
  ["confirmed", "booker_cancel_after_cutoff"],
  ["confirmed", "trainer_cancel"],
  ["confirmed", "reschedule_before_cutoff"],
];

const names = (s: State, e: Event) => {
  const r = transition(s, e);
  if (!r.ok) throw new Error(r.error);
  return { state: r.state, via: r.via, effects: r.effects.map(effectName) };
};

describe("AC-7.3: every row of the PLAN 8.3 table", () => {
  it("none + claim succeeded -> held; paid creates a Checkout Session expiring in 30 minutes", () => {
    expect(transition("none", EVENTS.claim_succeeded)).toEqual({
      ok: true,
      state: "held",
      via: [],
      effects: [{ kind: "create_checkout", expiresInSeconds: CHECKOUT_EXPIRES_SECONDS }],
    });
    expect(CHECKOUT_EXPIRES_SECONDS).toBe(1800);
    // A free session creates no Checkout Session.
    expect(names("none", { type: "claim_succeeded", paid: false })).toEqual({
      state: "held",
      via: [],
      effects: [],
    });
  });

  it("held + free session -> confirmed: write calendar event, send emails", () => {
    expect(names("held", EVENTS.free_session)).toEqual({
      state: "confirmed",
      via: [],
      effects: [
        "write_calendar_event",
        "send_email:booking_confirmed",
        "send_email:trainer_new_booking",
      ],
    });
  });

  it("held + checkout.session.completed -> confirmed: record payment, calendar, emails", () => {
    expect(names("held", EVENTS.checkout_completed)).toEqual({
      state: "confirmed",
      via: [],
      effects: [
        "record_payment",
        "write_calendar_event",
        "send_email:booking_confirmed",
        "send_email:trainer_new_booking",
      ],
    });
  });

  it("held + hold expired -> expired: call Stripe expire on the session (paid only)", () => {
    expect(names("held", EVENTS.hold_expired)).toEqual({
      state: "expired",
      via: [],
      effects: ["expire_checkout"],
    });
    expect(names("held", { type: "hold_expired", paid: false })).toEqual({
      state: "expired",
      via: [],
      effects: [],
    });
  });

  it("expired + late checkout, claim retried and succeeded -> confirmed: same as confirmed", () => {
    expect(names("expired", EVENTS.late_checkout_claim_succeeded)).toEqual(
      names("held", EVENTS.checkout_completed),
    );
  });

  it("expired + late checkout, claim failed -> refunded: full refund, late_payment_refunded", () => {
    expect(transition("expired", EVENTS.late_checkout_claim_failed)).toEqual({
      ok: true,
      state: "refunded",
      via: [],
      effects: [
        { kind: "refund", rule: "full" },
        { kind: "send_email", template: "late_payment_refunded" },
      ],
    });
  });

  it("confirmed + booker cancels before cutoff -> cancelled then refunded, per the policy", () => {
    const r = transition("confirmed", EVENTS.booker_cancel_before_cutoff);
    expect(r).toMatchObject({ ok: true, state: "refunded", via: ["cancelled"] });
    expect(r.ok && r.effects[0]).toEqual({ kind: "refund", rule: "policy" });
    expect(names("confirmed", EVENTS.booker_cancel_before_cutoff).effects).toEqual([
      "refund",
      "delete_calendar_event",
      "send_email:cancelled",
      "send_email:trainer_cancelled",
      "send_email:refunded",
    ]);
    // A free booking has nothing to refund: it ends cancelled.
    expect(names("confirmed", { type: "booker_cancel_before_cutoff", refundCents: 0 })).toEqual({
      state: "cancelled",
      via: [],
      effects: ["delete_calendar_event", "send_email:cancelled", "send_email:trainer_cancelled"],
    });
  });

  it("confirmed + booker cancels after cutoff -> cancelled: delete calendar event, emails", () => {
    expect(names("confirmed", EVENTS.booker_cancel_after_cutoff)).toEqual({
      state: "cancelled",
      via: [],
      effects: ["delete_calendar_event", "send_email:cancelled", "send_email:trainer_cancelled"],
    });
  });

  it("confirmed + trainer cancels -> cancelled then refunded: full refund always", () => {
    const r = transition("confirmed", EVENTS.trainer_cancel);
    expect(r).toMatchObject({ ok: true, state: "refunded", via: ["cancelled"] });
    expect(r.ok && r.effects[0]).toEqual({ kind: "refund", rule: "full" });
    expect(names("confirmed", { type: "trainer_cancel", paidCents: 0 })).toEqual({
      state: "cancelled",
      via: [],
      effects: ["delete_calendar_event", "send_email:cancelled"],
    });
  });

  it("confirmed + reschedule before cutoff -> confirmed: claim the new slot first, then release", () => {
    expect(names("confirmed", EVENTS.reschedule_before_cutoff)).toEqual({
      state: "confirmed",
      via: [],
      effects: [
        "claim_new_slot#1",
        "release_old_slot#1",
        "update_calendar_event#1",
        "send_email:rescheduled#1",
      ],
    });
    // A different price is refused in v1.
    expect(
      transition("confirmed", {
        type: "reschedule_before_cutoff",
        newStartAt: 1,
        samePrice: false,
        seq: 1,
      }),
    ).toEqual({ ok: false, error: "a different price is refused in v1" });
    // Without a valid sequence number the effects could not be keyed (S2).
    for (const seq of [0, -1, 1.5, Number.NaN])
      expect(
        transition("confirmed", {
          type: "reschedule_before_cutoff",
          newStartAt: 1,
          samePrice: true,
          seq,
        }),
      ).toEqual({ ok: false, error: "a reschedule needs its sequence number (1, 2, ...)" });
    // The new start is carried on the effects that need it.
    const r = transition("confirmed", EVENTS.reschedule_before_cutoff);
    expect(r.ok && r.effects[0]).toEqual({
      kind: "claim_new_slot",
      startAt: 1_894_021_200,
      seq: 1,
    });
  });

  it("the table above lists every event type once", () => {
    expect(TABLE.map(([, e]) => e).sort()).toEqual([...EVENT_TYPES].sort());
  });
});

describe("AC-7.3: every undefined (state, event) pair is an error", () => {
  const defined = new Set(TABLE.map(([s, e]) => `${s}/${e}`));
  const undefinedPairs = STATES.flatMap((s) =>
    EVENT_TYPES.filter((e) => !defined.has(`${s}/${e}`)).map((e) => [s, e] as const),
  );

  it("there are 6 states x 10 events - 10 rows = 50 undefined pairs", () => {
    expect(undefinedPairs).toHaveLength(STATES.length * EVENT_TYPES.length - TABLE.length);
    expect(undefinedPairs).toHaveLength(50);
  });

  it.each(undefinedPairs)("%s + %s -> error", (state, event) => {
    expect(transition(state, EVENTS[event])).toEqual({
      ok: false,
      error: `no transition for ${event} in state ${state}`,
    });
  });

  it("terminal states accept nothing", () => {
    for (const s of ["cancelled", "refunded"] as const)
      for (const e of EVENT_TYPES) expect(transition(s, EVENTS[e]).ok).toBe(false);
  });
});

describe("S2: effect names", () => {
  it("are unique within every transition, so each effect has its own key", () => {
    for (const [s, e] of TABLE) {
      const r = transition(s, EVENTS[e]);
      if (!r.ok) continue;
      const n = r.effects.map(effectName);
      expect(new Set(n).size).toBe(n.length);
    }
  });

  it("every effect name differs between reschedules, including A to B and back to A", () => {
    const A = 1_894_021_200;
    const B = A + 3600;
    const move = (newStartAt: number, seq: number) =>
      names("confirmed", { type: "reschedule_before_cutoff", newStartAt, samePrice: true, seq })
        .effects;
    const all = [move(B, 1), move(A, 2), move(B, 3)].flat();
    expect(all).toHaveLength(12);
    expect(new Set(all).size).toBe(12);
    // And none collides with the names of the confirmation itself.
    const confirmed = names("held", EVENTS.free_session).effects;
    for (const n of confirmed) expect(all).not.toContain(n);
  });
});
