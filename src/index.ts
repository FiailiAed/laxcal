// Copyright 1822 LACROSSE LLC
import { Hono } from "hono";
import { pingDatabase } from "./platform/database.ts";
import type { Env } from "./platform/env.ts";
import { healthz } from "./routes/system/healthz.ts";

const app = new Hono<{ Bindings: Env }>();

app.get("/healthz", (c) => healthz(() => pingDatabase(c.env))(c));

export default app;
