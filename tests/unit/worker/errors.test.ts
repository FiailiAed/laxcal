// Copyright 1822 LACROSSE LLC
// WP4 security review (INFO): the real app's error handler logs only a fixed code and answers a
// plain 500 page with the SEC7 headers. It never logs the error text, a token or an email (SEC10).
import { env } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";
import app, { createApp } from "../../../src/index.ts";

const TOKEN = "A".repeat(43);
const SECRET_TEXT = `D1 exploded for alice@example.com token ${TOKEN} SELECT * FROM auth_sessions`;

/** Bindings whose database throws on every use, with sensitive text in the error. */
const broken = Object.assign({}, env, {
  DB: new Proxy(
    {},
    {
      get() {
        throw new Error(SECRET_TEXT);
      },
    },
  ) as D1Database,
});

afterEach(() => vi.restoreAllMocks());

function spyLogs() {
  return (["error", "warn", "log", "info", "debug"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {}),
  );
}

function logged(spies: ReturnType<typeof spyLogs>): string[] {
  return spies.flatMap((s) => s.mock.calls.map((args) => args.map(String).join(" ")));
}

it("an error in the /app guard gives a plain 500 with SEC7 headers and a fixed log line", async () => {
  const spies = spyLogs();
  const res = await app.request(
    "/app",
    { headers: { cookie: `__Host-laxcal_session=${TOKEN}` } },
    broken,
  );
  expect(res.status).toBe(500);
  expect(res.headers.get("content-type")).toContain("text/html");
  expect(res.headers.get("cache-control")).toBe("no-store");
  const csp = res.headers.get("content-security-policy") ?? "";
  expect(csp).toMatch(/^default-src 'none'; style-src 'nonce-[A-Za-z0-9+/]{22}=='/);
  expect(res.headers.get("referrer-policy")).toBe("same-origin");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("server-timing")).toMatch(/^route;dur=/);
  const body = await res.text();
  expect(body).toContain("<h1>Something went wrong</h1>");
  const nonce = /'nonce-([^']+)'/.exec(csp)?.[1] ?? "";
  expect(body).toContain(`<style nonce="${nonce}">`);
  for (const secret of [SECRET_TEXT, TOKEN, "alice@example.com", "exploded", "auth_sessions"]) {
    expect(body).not.toContain(secret);
  }
  expect(logged(spies)).toEqual(["error: GET /app"]);
});

it("an error in a POST route names that route and logs nothing else", async () => {
  const spies = spyLogs();
  const res = await createApp().request(
    "/app/start",
    { method: "POST", headers: { cookie: `__Host-laxcal_session=${TOKEN}` } },
    broken,
  );
  expect(res.status).toBe(500);
  const lines = logged(spies);
  expect(lines).toEqual(["error: POST /app/start"]);
  for (const l of lines) {
    expect(l).not.toContain(TOKEN);
    expect(l).not.toContain("alice@example.com");
  }
});

it("an error on a path no route matches is logged as unmatched", async () => {
  const spies = spyLogs();
  const res = await app.request(
    "/app/no/such/page",
    { headers: { cookie: `__Host-laxcal_session=${TOKEN}` } },
    broken,
  );
  expect(res.status).toBe(500);
  expect(logged(spies)).toEqual(["error: unmatched"]);
});
