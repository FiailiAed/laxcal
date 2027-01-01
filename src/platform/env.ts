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
  /**
   * SEC5 secret: the HMAC key that turns a client IP into the `hold_rate_log.ip_hash` stored for
   * the 10 holds per IP per hour limit. A Worker secret on staging and preview; a local-only plain
   * var in wrangler.jsonc. Missing means public booking POSTs are refused (fail closed).
   */
  RATE_LIMIT_KEY?: string;
  /**
   * P5 secret: the HMAC key of the booking form token (src/platform/form-token.ts). A Worker secret
   * on staging and preview; a local-only plain var in wrangler.jsonc. Missing means the booking
   * form is not offered (fail closed).
   */
  FORM_TOKEN_KEY?: string;
};
