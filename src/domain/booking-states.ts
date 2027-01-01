// Copyright 1822 LACROSSE LLC
// PLAN 8.3, the booking state machine. S1: a pure function (state, event) -> { state, effects }.
// The effects are data; src/domain/effects.ts runs them, each once (S2).
//
// Every row of the 8.3 table is one case below, and every (state, event) pair not in the table is
// an error. Two readings of the table, both tested:
// - "cancelled then refunded": when there is money to return, the booking passes through cancelled
//   and ends refunded (`via: ["cancelled"]`). A free booking has nothing to refund, so it ends
//   cancelled with no refund effect.
// - Effects the table names in words are split into one effect per action, so each has its own
//   idempotency key: "send emails" is one send_email effect per template in PLAN 9.5.

export const STATES = ["none", "held", "confirmed", "expired", "cancelled", "refunded"] as const;
export type State = (typeof STATES)[number];

export type EmailTemplate =
  | "booking_confirmed"
  | "trainer_new_booking"
  | "cancelled"
  | "refunded"
  | "trainer_cancelled"
  | "rescheduled"
  | "late_payment_refunded";

export type Event =
  | { type: "claim_succeeded"; paid: boolean }
  | { type: "free_session" }
  | { type: "checkout_completed" }
  | { type: "hold_expired"; paid: boolean }
  | { type: "late_checkout_claim_succeeded" }
  | { type: "late_checkout_claim_failed" }
  | { type: "booker_cancel_before_cutoff"; refundCents: number }
  | { type: "booker_cancel_after_cutoff" }
  | { type: "trainer_cancel"; paidCents: number }
  | {
      type: "reschedule_before_cutoff";
      newStartAt: number;
      samePrice: boolean;
      /**
       * Which reschedule of this booking this is: 1 for the first, then 2, ... (the caller counts
       * the booking's earlier reschedules). Every effect of a reschedule is keyed by it, so a
       * booking moved A to B and back to A runs each effect again (S2).
       */
      seq: number;
    };

export type EventType = Event["type"];

export const EVENT_TYPES: readonly EventType[] = [
  "claim_succeeded",
  "free_session",
  "checkout_completed",
  "hold_expired",
  "late_checkout_claim_succeeded",
  "late_checkout_claim_failed",
  "booker_cancel_before_cutoff",
  "booker_cancel_after_cutoff",
  "trainer_cancel",
  "reschedule_before_cutoff",
];

/** Stripe's minimum Checkout expiry (S4). The 10 minute hold is enforced by LAXCAL. */
export const CHECKOUT_EXPIRES_SECONDS = 1800;

export type Effect =
  | { kind: "create_checkout"; expiresInSeconds: number }
  | { kind: "expire_checkout" }
  | { kind: "record_payment" }
  | { kind: "write_calendar_event" }
  | { kind: "update_calendar_event"; startAt: number; seq: number }
  | { kind: "delete_calendar_event" }
  /** `seq` only for an email sent once per reschedule. */
  | { kind: "send_email"; template: EmailTemplate; seq?: number }
  /** `full`: the whole payment. `policy`: per the booking's policy_snapshot_json (WP12). */
  | { kind: "refund"; rule: "full" | "policy" }
  | { kind: "claim_new_slot"; startAt: number; seq: number }
  | { kind: "release_old_slot"; startAt: number; seq: number };

export type Transition =
  | { ok: true; state: State; via: State[]; effects: Effect[] }
  | { ok: false; error: string };

/**
 * The name an effect is keyed by (S2: booking ID plus effect name). Effects that can happen more
 * than once in a booking's life (a reschedule) carry the reschedule's sequence number, so every
 * reschedule has its own keys, even one back to an earlier start.
 */
export function effectName(e: Effect): string {
  switch (e.kind) {
    case "send_email":
      return e.seq === undefined ? `send_email:${e.template}` : `send_email:${e.template}#${e.seq}`;
    case "update_calendar_event":
    case "claim_new_slot":
    case "release_old_slot":
      return `${e.kind}#${e.seq}`;
    default:
      return e.kind;
  }
}

const email = (template: EmailTemplate): Effect => ({ kind: "send_email", template });

/** "write calendar event, send emails" (rows 2, 3 and 5). */
const CONFIRM: Effect[] = [
  { kind: "write_calendar_event" },
  email("booking_confirmed"),
  email("trainer_new_booking"),
];

const ok = (state: State, effects: Effect[], via: State[] = []): Transition => ({
  ok: true,
  state,
  via,
  effects,
});

/** Cancel effects, plus a refund when `cents` > 0 (then the booking ends refunded). */
function cancel(rule: "full" | "policy", cents: number, toTrainer: boolean): Transition {
  const effects: Effect[] = [{ kind: "delete_calendar_event" }, email("cancelled")];
  if (toTrainer) effects.push(email("trainer_cancelled"));
  if (!(cents > 0)) return ok("cancelled", effects);
  return ok("refunded", [{ kind: "refund", rule }, ...effects, email("refunded")], ["cancelled"]);
}

export function transition(state: State, event: Event): Transition {
  const from = (required: State, then: () => Transition): Transition =>
    state === required
      ? then()
      : { ok: false, error: `no transition for ${event.type} in state ${state}` };
  switch (event.type) {
    case "claim_succeeded":
      return from("none", () =>
        ok(
          "held",
          event.paid
            ? [{ kind: "create_checkout", expiresInSeconds: CHECKOUT_EXPIRES_SECONDS }]
            : [],
        ),
      );
    case "free_session":
      return from("held", () => ok("confirmed", CONFIRM));
    case "checkout_completed":
      return from("held", () => ok("confirmed", [{ kind: "record_payment" }, ...CONFIRM]));
    case "hold_expired":
      return from("held", () => ok("expired", event.paid ? [{ kind: "expire_checkout" }] : []));
    case "late_checkout_claim_succeeded":
      return from("expired", () => ok("confirmed", [{ kind: "record_payment" }, ...CONFIRM]));
    case "late_checkout_claim_failed":
      return from("expired", () =>
        ok("refunded", [{ kind: "refund", rule: "full" }, email("late_payment_refunded")]),
      );
    case "booker_cancel_before_cutoff":
      return from("confirmed", () => cancel("policy", event.refundCents, true));
    case "booker_cancel_after_cutoff":
      return from("confirmed", () => cancel("policy", 0, true));
    case "trainer_cancel":
      return from("confirmed", () => cancel("full", event.paidCents, false));
    case "reschedule_before_cutoff":
      return from("confirmed", () => {
        if (!event.samePrice) return { ok: false, error: "a different price is refused in v1" };
        if (!(Number.isInteger(event.seq) && event.seq >= 1)) {
          return { ok: false, error: "a reschedule needs its sequence number (1, 2, ...)" };
        }
        const at = event.newStartAt;
        const seq = event.seq;
        // Claim the new slot first, then release the old one (PLAN 8.3).
        return ok("confirmed", [
          { kind: "claim_new_slot", startAt: at, seq },
          { kind: "release_old_slot", startAt: at, seq },
          { kind: "update_calendar_event", startAt: at, seq },
          { kind: "send_email", template: "rescheduled", seq },
        ]);
      });
  }
}
