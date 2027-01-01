// Copyright 1822 LACROSSE LLC
// WP4 security review (INFO): Hono's default error handler logs the raw error. This one logs only
// a fixed code naming the route (SEC10: never error text, tokens or emails) and answers with a
// plain 500 page. SEC7 headers come from securityHeaders(), which wraps this handler.
import type { Context } from "hono";
import { matchedRoutes } from "hono/route";
import { serverErrorPage } from "../views/pages/server-error.tsx";

/**
 * The route that would have answered: method and registered pattern (e.g. "POST /app/start"),
 * never the request path or any value from the request. Middleware (method ALL) is skipped, so an
 * error in the /app guard still names the page. "unmatched" when no route fits.
 */
export function routeName(c: Context): string {
  const route = matchedRoutes(c)
    .filter((r) => r.method !== "ALL")
    .at(-1);
  return route ? `${route.method} ${route.path}` : "unmatched";
}

export function onError(_err: Error, c: Context): Response {
  console.error(`error: ${routeName(c)}`);
  c.header("Cache-Control", "no-store");
  const nonce: unknown = c.get("nonce");
  return c.html(serverErrorPage(typeof nonce === "string" ? nonce : ""), 500);
}
