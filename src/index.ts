// Copyright 1822 LACROSSE LLC
import { Hono } from "hono";
import { pingDatabase } from "./platform/database.ts";
import type { Env } from "./platform/env.ts";
import { type HeaderVariables, securityHeaders } from "./platform/headers.ts";
import { staticPages } from "./routes/public/static.ts";
import { healthz } from "./routes/system/healthz.ts";

const app = new Hono<{ Bindings: Env; Variables: HeaderVariables }>();

// SEC7: first, so it also covers 404s and errors.
app.use("*", securityHeaders());

app.route("/", staticPages);

app.get("/healthz", (c) =>
  healthz(async () => {
    const start = performance.now();
    const ok = await pingDatabase(c.env);
    c.set("dbMs", performance.now() - start);
    return ok;
  })(c),
);

export default app;
