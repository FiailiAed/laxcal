// Copyright 1822 LACROSSE LLC
import { ping } from "../db/health.ts";
import type { Env } from "./env.ts";
import type { Sql } from "./sql.ts";

/** The D1 binding as the `Sql` interface src/db uses. Fails to compile if D1 stops fitting it. */
export function database(env: Env): Sql {
  return env.DB;
}

/** True when D1 answers `SELECT 1`. Never throws. The SQL lives in src/db (SEC4, AC-3.2). */
export async function pingDatabase(env: Env): Promise<boolean> {
  try {
    return await ping(database(env));
  } catch {
    return false;
  }
}
