// Copyright 1822 LACROSSE LLC
import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { expect, it } from "vitest";
import app from "../../../src/index.ts";
import { type HeaderVariables, securityHeaders } from "../../../src/platform/headers.ts";

const NONCE = /style-src 'nonce-([A-Za-z0-9+/]{22}==)'/;

function expectSec7(res: Response): string {
  const csp = res.headers.get("content-security-policy") ?? "";
  const nonce = NONCE.exec(csp)?.[1] ?? "";
  expect(csp).toBe(
    `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  );
  expect(nonce).not.toBe("");
  expect(res.headers.get("referrer-policy")).toBe("same-origin");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("server-timing")).toMatch(
    /^route;dur=[\d.]+, db;dur=[\d.]+, avail;dur=[\d.]+, render;dur=[\d.]+$/,
  );
  return nonce;
}

it.each([
  ["/", 200],
  ["/privacy", 200],
  ["/terms", 200],
  ["/healthz", 200],
  ["/nope", 404],
])("SEC7 headers on %s (AC-2.5)", async (path, status) => {
  const res = await app.request(path, {}, env);
  expect(res.status).toBe(status);
  expectSec7(res);
});

it("SEC7 headers are present on HEAD, POST 404 and a server error", async () => {
  expectSec7(await app.request("/", { method: "HEAD" }, env));
  expectSec7(await app.request("/nope", { method: "POST" }, env));
  const failing = new Hono<{ Variables: HeaderVariables }>();
  failing.use("*", securityHeaders());
  failing.get("/boom", () => {
    throw new Error("boom");
  });
  failing.onError((_e, c) => c.text("error", 500));
  const res = await failing.request("/boom");
  expect(res.status).toBe(500);
  expectSec7(res);
});

it("the nonce is fresh per response and matches the style tag", async () => {
  const a = await app.request("/", {}, env);
  const b = await app.request("/", {}, env);
  const nonce = expectSec7(a);
  expect(expectSec7(b)).not.toBe(nonce);
  expect(await a.text()).toContain(`<style nonce="${nonce}">`);
});

it.each([
  ["/", "LAXCAL: booking for lacrosse training", "free booking software"],
  ["/privacy", "Privacy | LAXCAL", "[[LEGAL: privacy]]"],
  ["/terms", "Terms | LAXCAL", "[[LEGAL: terms]]"],
])("%s renders its title, metadata, inlined CSS and footer", async (path, title, text) => {
  const res = await app.request(path, {}, env);
  expect(res.headers.get("content-type")).toContain("text/html");
  const body = await res.text();
  expect(body).toContain(`<title>${title}</title>`);
  expect(body).toContain('<meta name="description" content="');
  expect(body).toContain(`<meta property="og:title" content="${title}"/>`);
  expect(body).toContain('<meta property="og:description" content="');
  expect(body).toContain(text);
  // AC-2.1: the real stylesheet, unescaped.
  expect(body).toContain("/* Copyright 1822 LACROSSE LLC */");
  expect(body).toContain('"Segoe UI"');
  expect(body).toContain('<a href="/">Powered by LAXCAL</a>');
  // C5, C6, C8: nothing external, no script, no image.
  expect(body).not.toMatch(/<script|<img|<link|https?:\/\//);
});

it("the home page links to sign-in", async () => {
  const body = await (await app.request("/", {}, env)).text();
  expect(body).toContain('href="/login"');
});
