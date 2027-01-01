// Copyright 1822 LACROSSE LLC
// PLAN 8.3 S1 and S2: the runner that carries out a transition's effects. It does no I/O itself:
// the ledger (D1, src/db/effects.ts) and the handlers (providers) are passed in.
//
// The effects a transition owes are written to the ledger as `pending` rows in the same D1 batch
// as the state change (src/db/claims.ts confirmHold), so a crash after the change never loses
// them. Then runOwed carries them out:
// - S2: every effect is keyed by booking ID plus effect name. An effect runs only after its row
//   is taken (pending, or `running` for longer than the stale time, from a run that died) and is
//   marked done after it succeeds, so running the same effects twice acts once.
// - Order: effects run in the order they were owed. When one fails it goes back to pending and
//   the run stops, so a retry runs it and the rest in order (a reschedule never releases the old
//   slot after failing to claim the new one). When another run holds one, this run stops too.
// runOwed is also the retry path: a later job calls it for every booking that owes effects.
import { type Effect, effectName } from "./booking-states.ts";

type HandlerFor<K extends Effect["kind"]> = (
  bookingId: string,
  effect: Extract<Effect, { kind: K }>,
  /** `<bookingId>:<effect name>`: pass on as the provider's idempotency key (Resend, Stripe). */
  idempotencyKey: string,
) => Promise<void>;

/** One handler per effect kind. Later work packages implement them with real providers. */
export type EffectHandlers = { [K in Effect["kind"]]: HandlerFor<K> };

/** An effect as the ledger stores it. */
export type OwedEffect = { name: string; effect: Effect };

/** The rows a transition owes, named for S2. */
export function owe(effects: readonly Effect[]): OwedEffect[] {
  return effects.map((effect) => ({ name: effectName(effect), effect }));
}

export type EffectLedger = {
  /** The booking's effects that are not done, in the order they were owed. */
  owed(bookingId: string): Promise<OwedEffect[]>;
  /** Takes one effect to run. True when this caller now runs it. */
  claim(bookingId: string, name: string): Promise<boolean>;
  /** Marks a taken effect done. */
  done(bookingId: string, name: string): Promise<void>;
  /** Puts a taken effect back to pending, unrun. */
  release(bookingId: string, name: string): Promise<void>;
};

export type RunResult = {
  /** Effects this run carried out. */
  ran: string[];
  /** The effect that failed, if any. It is pending again. */
  failed: string[];
  /** Effects left for a later run: after a failure, or behind one another run holds. */
  left: string[];
};

export async function runOwed(
  bookingId: string,
  handlers: EffectHandlers,
  ledger: EffectLedger,
): Promise<RunResult> {
  const result: RunResult = { ran: [], failed: [], left: [] };
  let stopped = false;
  for (const { name, effect } of await ledger.owed(bookingId)) {
    if (stopped || !(await ledger.claim(bookingId, name))) {
      stopped = true;
      result.left.push(name);
      continue;
    }
    const handler = handlers[effect.kind] as (id: string, e: Effect, key: string) => Promise<void>;
    try {
      await handler(bookingId, effect, `${bookingId}:${name}`);
    } catch {
      await ledger.release(bookingId, name);
      result.failed.push(name);
      stopped = true;
      continue;
    }
    await ledger.done(bookingId, name);
    result.ran.push(name);
  }
  return result;
}

/**
 * WP7's handlers: each effect is recorded in the ledger and does nothing else yet. WP7 sends
 * nothing outside LAXCAL. The work package that replaces each one:
 * - send_email: WP8 (EmailProvider, src/providers/email/)
 * - write/update/delete_calendar_event: WP9 (CalendarProvider, src/providers/calendar/)
 * - create/expire_checkout, record_payment, refund: WP11 and WP12 (PaymentProvider)
 * - claim_new_slot, release_old_slot: WP12 (reschedule)
 */
const nothing = async (): Promise<void> => {};
export const WP7_HANDLERS: EffectHandlers = {
  create_checkout: nothing,
  expire_checkout: nothing,
  record_payment: nothing,
  write_calendar_event: nothing,
  update_calendar_event: nothing,
  delete_calendar_event: nothing,
  send_email: nothing,
  refund: nothing,
  claim_new_slot: nothing,
  release_old_slot: nothing,
};
