// Copyright 1822 LACROSSE LLC
import { Hono } from "hono";
import type { AppDeps, AppEnv } from "./platform/context.ts";
import { defaultDeps } from "./platform/context.ts";
import { pingDatabase } from "./platform/database.ts";
import { onError } from "./platform/errors.ts";
import { securityHeaders } from "./platform/headers.ts";
import { appGuard, appRoutes } from "./routes/app/index.ts";
import { bookingRoutes } from "./routes/public/booking.ts";
import { loginRoutes } from "./routes/public/login.ts";
import { staticPages } from "./routes/public/static.ts";
import { authRoutes } from "./routes/system/auth.ts";
import { healthz } from "./routes/system/healthz.ts";

/** The Worker app. Tests pass their own deps (a fake Google, a fixed clock). */
export function createApp(deps: AppDeps = defaultDeps) {
  const app = new Hono<AppEnv>();

  // SEC7: first, so it also covers 404s, redirects and errors.
  app.use("*", securityHeaders());
  // AC-4.5: every /app path, matched or not, needs a session. Other paths skip it.
  app.use("*", appGuard(deps));
  // SEC10: a fixed log line and a plain 500 page; never the error text (WP4 security review).
  app.onError(onError);

  app.route("/", staticPages);
  app.route("/", loginRoutes);
  app.route("/", authRoutes(deps));
  app.route("/", appRoutes(deps));

  app.get("/healthz", (c) =>
    healthz(async () => {
      const start = performance.now();
      const ok = await pingDatabase(c.env);
      c.set("dbMs", performance.now() - start);
      return ok;
    })(c),
  );

  // Last: /:org and /:org/:session match any one- or two-segment path, so every fixed route above
  // must answer first.
  app.route("/", bookingRoutes(deps));

  return app;
}

export default createApp();
