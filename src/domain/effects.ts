// Copyright 1822 LACROSSE LLC
// PLAN 8.3 S1 and S2: the runner that carries out a transition's effects. It does no I/O itself:
// the ledger (D1, src/db/effects.ts) and the handlers (providers) are passed in.
//
// S2: every effect is keyed by booking ID plus effect name. Before an effect runs, the runner
// claims its key in the ledger; a key that is already claimed or done is skipped, so running the
// same effects twice (a retried request, two runners at once) acts once. After the effect succeeds
// the key is marked done. When an effect fails, it and every later effect of the same run are
// released unrun, so a retry runs them in order (a reschedule never releases the old slot after
// failing to claim the new one).
import { type Effect, effectName } from "./booking-states.ts";

type HandlerFor<K extends Effect["kind"]> = (
  bookingId: string,
  effect: Extract<Effect, { kind: K }>,
  /** `<bookingId>:<effect name>`: pass on as the provider's idempotency key (Resend, Stripe). */
  idempotencyKey: string,
) => Promise<void>;

/** One handler per effect kind. Later work packages implement them with real providers. */
export type EffectHandlers = { [K in Effect["kind"]]: HandlerFor<K> };

export type EffectLedger = {
  /** Claims the names not yet claimed for this booking; returns those this run now owns. */
  claim(bookingId: string, names: readonly string[]): Promise<ReadonlySet<string>>;
  /** Marks owned names done. */
  done(bookingId: string, names: readonly string[]): Promise<void>;
  /** Gives owned names back unrun, so a later run can try them. */
  release(bookingId: string, names: readonly string[]): Promise<void>;
};

export type RunResult = {
  /** Effects this run carried out. */
  ran: string[];
  /** Effects already claimed or done by an earlier or concurrent run. */
  skipped: string[];
  /** The effect that failed, if any, then the effects left unrun after it. */
  failed: string[];
};

export async function runEffects(
  bookingId: string,
  effects: readonly Effect[],
  handlers: EffectHandlers,
  ledger: EffectLedger,
): Promise<RunResult> {
  const names = effects.map(effectName);
  const result: RunResult = { ran: [], skipped: [], failed: [] };
  if (names.length === 0) return result;
  const owned = await ledger.claim(bookingId, names);
  for (const [i, effect] of effects.entries()) {
    const name = names[i] as string;
    if (!owned.has(name)) {
      result.skipped.push(name);
      continue;
    }
    if (result.failed.length > 0) {
      result.failed.push(name);
      continue;
    }
    const handler = handlers[effect.kind] as (id: string, e: Effect, key: string) => Promise<void>;
    try {
      await handler(bookingId, effect, `${bookingId}:${name}`);
      result.ran.push(name);
    } catch {
      result.failed.push(name);
    }
  }
  if (result.ran.length > 0) await ledger.done(bookingId, result.ran);
  if (result.failed.length > 0) await ledger.release(bookingId, result.failed);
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
