// Copyright 1822 LACROSSE LLC
// SEC7: response headers for every response, with a fresh CSP nonce per response.
import type { MiddlewareHandler } from "hono";

export type HeaderVariables = {
  nonce: string;
  /** Milliseconds spent in D1, availability and rendering, set by the route. */
  dbMs?: number;
  availMs?: number;
  renderMs?: number;
};

/** 128 random bits, base64. */
export function createNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))));
}

export function contentSecurityPolicy(nonce: string): string {
  return [
    "default-src 'none'",
    `style-src 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`,
    // The three below do not fall back to default-src, so each is set.
    // WP4: form-action stays 'self'. Chrome also applies form-action to the redirects that follow
    // a form POST, so a POST that redirected to accounts.google.com would be blocked. Sign-in is
    // therefore started by a plain link (GET /auth/google/start, 303 to Google), which form-action
    // does not govern, and every LAXCAL form posts to and redirects within its own origin.
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/**
 * Workers only advance the clock across I/O, so in production `route` and `render` can read 0.
 * The values are real measurements all the same.
 */
export function securityHeaders(): MiddlewareHandler<{ Variables: HeaderVariables }> {
  return async (c, next) => {
    const start = performance.now();
    const nonce = createNonce();
    c.set("nonce", nonce);
    await next();
    const db = c.get("dbMs") ?? 0;
    const avail = c.get("availMs") ?? 0;
    const render = c.get("renderMs") ?? 0;
    const route = Math.max(0, performance.now() - start - db - avail - render);
    const timing = Object.entries({ route, db, avail, render })
      .map(([name, ms]) => `${name};dur=${ms.toFixed(1)}`)
      .join(", ");
    const headers = c.res.headers;
    headers.set("Content-Security-Policy", contentSecurityPolicy(nonce));
    headers.set("Referrer-Policy", "same-origin");
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("Server-Timing", timing);
  };
}
