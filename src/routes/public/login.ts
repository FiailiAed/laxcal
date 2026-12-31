// Copyright 1822 LACROSSE LLC
// GET /login (PLAN 9.1). Static page: no D1 query and no Google call (C7).
import { Hono } from "hono";
import type { AppEnv } from "../../platform/context.ts";
import { LOGIN_ERRORS, type LoginError, loginPage } from "../../views/pages/login.tsx";

export const loginRoutes = new Hono<AppEnv>().get("/login", (c) => {
  const start = performance.now();
  const code = c.req.query("error");
  const error = code && Object.hasOwn(LOGIN_ERRORS, code) ? (code as LoginError) : undefined;
  const html = loginPage(c.get("nonce"), error);
  c.set("renderMs", performance.now() - start);
  return c.html(html, 200, { "cache-control": "no-store" });
});
