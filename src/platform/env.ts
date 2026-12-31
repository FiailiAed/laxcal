// Copyright 1822 LACROSSE LLC
// The only place Cloudflare types are named (plan CF3).
export type Env = {
  DB: D1Database;
  /** Plain var in wrangler.jsonc (top level for local, env.staging). Not set in production yet. */
  GOOGLE_CLIENT_ID?: string;
  /** Plain var: must equal a redirect URI registered on the Google client, exactly. */
  GOOGLE_REDIRECT_URI?: string;
  /** Secret: `wrangler secret` on the Worker, `.dev.vars` locally. Missing means sign-in is off. */
  GOOGLE_CLIENT_SECRET?: string;
};
