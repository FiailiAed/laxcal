// Copyright 1822 LACROSSE LLC
import { ping } from "../db/health.ts";
import type { Env } from "./env.ts";
import type { Db, Sql } from "./sql.ts";

/**
 * The D1 binding as an opaque `Db` handle. Only src/db can unwrap it (src/db/handle.ts).
 * The `Sql` annotation fails to compile if D1 stops fitting the interface src/db uses.
 */
export function database(env: Env): Db {
  const sql: Sql = env.DB;
  return sql as unknown as Db;
}

/** True when D1 answers `SELECT 1`. Never throws. The SQL lives in src/db (SEC4, AC-3.2). */
export async function pingDatabase(env: Env): Promise<boolean> {
  try {
    return await ping(database(env));
  } catch {
    return false;
  }
}
