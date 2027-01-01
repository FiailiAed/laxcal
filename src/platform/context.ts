// Copyright 1822 LACROSSE LLC
// The Hono environment every route shares, and the dependencies tests replace.
import type { EffectHandlers, EffectLedger } from "../domain/effects.ts";
import type { CalendarProvider } from "../providers/calendar/index.ts";
import type { Env } from "./env.ts";
import type { GoogleEndpoints } from "./google-oidc.ts";
import type { HeaderVariables } from "./headers.ts";
import type { Session } from "./session.ts";
import type { Db } from "./sql.ts";

export type AppVariables = HeaderVariables & {
  /** Set by the /app guard: the signed-in trainer. */
  session?: Session;
};

export type AppEnv = { Bindings: Env; Variables: AppVariables };

export type AppDeps = {
  /** Outbound fetch for Google. Tests pass a fake, so they never call Google. */
  fetch: typeof fetch;
  /** Unix seconds. */
  now: () => number;
  /** Google endpoints. Default: pinned from Google's discovery document. */
  googleEndpoints?: GoogleEndpoints;
  /** PLAN 8.2 step 2. Default: src/providers/calendar noCalendar (WP9 adds Google). */
  calendar?: CalendarProvider;
  /** PLAN 8.3 effect handlers. Default: WP7_HANDLERS in src/domain/effects.ts (record only). */
  effects?: EffectHandlers;
  /** The S2 effect ledger. Default: D1. Tests pass a failing one. */
  ledger?: (orgId: string, db: Db) => EffectLedger;
  /** Waits `ms` milliseconds; the freeBusy timeout uses it. Tests pass a fake. */
  sleep?: (ms: number) => Promise<void>;
};

export const defaultDeps: AppDeps = {
  fetch: (input, init) => fetch(input, init),
  now: () => Math.floor(Date.now() / 1000),
};
