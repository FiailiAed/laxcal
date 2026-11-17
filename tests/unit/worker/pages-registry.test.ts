// Copyright 1822 LACROSSE LLC
import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { expect, it } from "vitest";
import { pages } from "../../../scripts/pages.ts";
import app from "../../../src/index.ts";

type AnyApp = Hono<{ Bindings: { DB: D1Database } }>;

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
    if (seen.has(r.path)) continue;
    seen.add(r.path);
    if (/[:*]/.test(r.path)) {
      // Cannot be requested without a concrete URL: it needs a registered page that matches it.
      const re = patternToRegExp(r.path);
      if (!registered.some((p) => re.test(p.path))) missing.push(`${r.path} (pattern)`);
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
  bad.get("/secret", (c) => c.html("<p>x</p>"));
  bad.get("/text", (c) => c.text("x"));
  bad.get("/item/:id", (c) => c.html("<p>x</p>"));
  expect(await unregisteredHtmlRoutes(bad, [], env)).toEqual(["/secret", "/item/:id (pattern)"]);
  expect(
    await unregisteredHtmlRoutes(bad, [{ path: "/secret" }, { path: "/item/1" }], env),
  ).toEqual([]);
});
