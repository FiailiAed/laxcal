// Copyright 1822 LACROSSE LLC
// Test-only: the local D1 binding as raw `Sql`, for seeding fixtures and for SQL assertions.
// Source code never gets this: it holds the opaque `Db` from database(env) (AC-3.2).
import { env } from "cloudflare:workers";
import type { Sql } from "../../../src/platform/sql.ts";

export const rawSql: Sql = (env as unknown as { DB: Sql }).DB;
