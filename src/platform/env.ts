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
   * SEC5 secret: the HMAC key that turns a client IP into `hold_rate_log.ip_hash` and `wide_hash`
   * (the /64 and /48 hold limits). A Worker secret on staging and preview; locally `.dev.vars`
   * (copied from `.dev.vars.example`). Missing, shorter than 32 characters, or the public
   * placeholder outside localhost: booking is closed (src/platform/rate-limit.ts usableKey).
   */
  RATE_LIMIT_KEY?: string;
  /**
   * P5 secret: the HMAC key of the booking form token (src/platform/form-token.ts). A Worker secret
   * on staging and preview; locally `.dev.vars`. The same usableKey rules as RATE_LIMIT_KEY apply:
   * otherwise the booking form is not offered (fail closed).
   */
  FORM_TOKEN_KEY?: string;
};
