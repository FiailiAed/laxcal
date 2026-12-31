// Copyright 1822 LACROSSE LLC
// GET /healthz: D1 answers `SELECT 1`.
import type { Db } from "../platform/sql.ts";
import { unwrap } from "./handle.ts";

export const UNSCOPED = ["ping"] as const; // no organization involved

const queries = {
  ping: "SELECT 1 AS ok",
} as const;

export async function ping(db: Db): Promise<boolean> {
  const row = await unwrap(db).prepare(queries.ping).first<{ ok: number }>();
  return row?.ok === 1;
}

/** Test-only: the SQL text, for the query-plan test. Code outside src/db MUST NOT import it. */
export const __test__ = { queries };
