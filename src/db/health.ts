// Copyright 1822 LACROSSE LLC
// GET /healthz: D1 answers `SELECT 1`.
import type { Sql } from "../platform/sql.ts";

export const UNSCOPED = ["ping"] as const; // no organization involved

export const queries = {
  ping: "SELECT 1 AS ok",
} as const;

export async function ping(db: Sql): Promise<boolean> {
  const row = await db.prepare(queries.ping).first<{ ok: number }>();
  return row?.ok === 1;
}
