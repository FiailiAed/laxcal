// Copyright 1822 LACROSSE LLC
// The Hono environment every route shares, and the dependencies tests replace.
import type { Env } from "./env.ts";
import type { GoogleEndpoints } from "./google-oidc.ts";
import type { HeaderVariables } from "./headers.ts";
import type { Session } from "./session.ts";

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
};

export const defaultDeps: AppDeps = {
  fetch: (input, init) => fetch(input, init),
  now: () => Math.floor(Date.now() / 1000),
};
