// Copyright 1822 LACROSSE LLC
import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { expect, it } from "vitest";
import { pages } from "../../../scripts/pages.ts";
import app from "../../../src/index.ts";

// Only what the detector uses, so apps with any Variables type fit.
type AnyApp = {
  routes: Hono["routes"];
  request(path: string, init: RequestInit, env: { DB: D1Database }): Response | Promise<Response>;
};

function patternToRegExp(path: string): RegExp {
  const body = path
    .split("/")
    .map((seg) =>
      seg.startsWith(":") || seg === "*" ? "[^/]+" : seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("/");
  return new RegExp(`^${body}$`);
}

/** GET routes that serve HTML but are missing from the page registry. Fail closed on patterns. */
async function unregisteredHtmlRoutes(
  a: AnyApp,
  registered: { path: string }[],
  bindings: { DB: D1Database },
): Promise<string[]> {
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const r of a.routes) {
    if (r.method !== "GET" && r.method !== "ALL") continue;
    // `app.use("*", ...)` / `app.use(mw)` is middleware (method ALL, path * or /*), not a page.
    // An `app.all("*", …)` HTML page is skipped by this rule too, so never serve pages that way.
    if (r.method === "ALL" && (r.path === "*" || r.path === "/*")) continue;
    if (seen.has(r.path)) continue;
    seen.add(r.path);
    if (/[:*]/.test(r.path)) {
      // Cannot be requested without a concrete URL: it needs a registered page that matches it.
      const re = patternToRegExp(r.path);
      // A route matches the path only; a registered page's query string (?start=) is not part of it.
      const path = (p: { path: string }) => p.path.split("?")[0] ?? "";
      if (!registered.some((p) => re.test(path(p)))) missing.push(`${r.path} (pattern)`);
      continue;
    }
    const res = await a.request(r.path, {}, bindings);
    if ((res.headers.get("content-type") ?? "").includes("text/html")) {
      if (!registered.some((p) => p.path === r.path)) missing.push(r.path);
    }
  }
  return missing;
}

it("every HTML GET route of the app is listed in scripts/pages.ts", async () => {
  expect(await unregisteredHtmlRoutes(app, pages, env)).toEqual([]);
});

it("the detector catches an HTML route that is not registered", async () => {
  const bad = new Hono<{ Bindings: { DB: D1Database } }>();
  // Catch-all middleware must be skipped, not reported as an unmatched pattern.
  bad.use("*", async (_c, next) => {
    await next();
  });
  bad.use(async (_c, next) => {
    await next();
  });
  bad.use("/*", async (_c, next) => {
    await next();
  });
  bad.get("/secret", (c) => c.html("<p>x</p>"));
  bad.get("/text", (c) => c.text("x"));
  bad.get("/item/:id", (c) => c.html("<p>x</p>"));
  expect(await unregisteredHtmlRoutes(bad, [], env)).toEqual(["/secret", "/item/:id (pattern)"]);
  expect(
    await unregisteredHtmlRoutes(bad, [{ path: "/secret" }, { path: "/item/1" }], env),
  ).toEqual([]);
  // The middleware routes really are method ALL with path /* (Hono normalises "*"), so the skip
  // is exercised.
  expect(bad.routes.filter((r) => r.method === "ALL").map((r) => r.path)).toEqual([
    "/*",
    "/*",
    "/*",
  ]);
});

it("the middleware skip is narrow: a GET catch-all page and scoped middleware are still checked", async () => {
  const a = new Hono<{ Bindings: { DB: D1Database } }>();
  a.use("*", async (_c, next) => {
    await next();
  });
  a.use("/admin/*", async (_c, next) => {
    await next();
  });
  a.get("*", (c) => c.html("<p>404</p>"));
  expect(await unregisteredHtmlRoutes(a, [], env)).toEqual(["/admin/* (pattern)", "/* (pattern)"]);
});
