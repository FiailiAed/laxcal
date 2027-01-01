// Copyright 1822 LACROSSE LLC
// AC-3.1: an index serves every query in src/db. Each query is planned by the real local D1 with
// EXPLAIN QUERY PLAN, and no step may be a full SCAN of a table: every table access is a SEARCH
// on an index or primary key. (tests/unit/node/db-modules.test.ts checks that every src/db module
// with queries is imported here.)
import { describe, expect, it } from "vitest";
import * as admin from "../../../src/db/admin.ts";
import * as availability from "../../../src/db/availability.ts";
import * as bookings from "../../../src/db/bookings.ts";
import * as claims from "../../../src/db/claims.ts";
import * as effects from "../../../src/db/effects.ts";
import * as health from "../../../src/db/health.ts";
import * as occurrences from "../../../src/db/occurrences.ts";
import * as organizations from "../../../src/db/organizations.ts";
import * as publicPages from "../../../src/db/public.ts";
import * as sessionTypes from "../../../src/db/session-types.ts";
import * as sessions from "../../../src/db/sessions.ts";
import * as users from "../../../src/db/users.ts";
import { rawSql } from "../../fixtures/db/raw.ts";

const db = rawSql;

const MODULES = {
  admin,
  availability,
  bookings,
  claims,
  effects,
  health,
  occurrences,
  organizations,
  publicPages,
  sessions,
  sessionTypes,
  users,
};

/** Number of parameters SQLite assigns: a bare ? is one more than the largest number so far. */
function paramCount(sql: string): number {
  const noStrings = sql.replace(/'(?:[^']|'')*'/g, "''");
  let largest = 0;
  for (const m of noStrings.matchAll(/\?(\d+)?/g)) {
    largest = m[1] ? Math.max(largest, Number(m[1])) : largest + 1;
  }
  return largest;
}

async function plan(sql: string): Promise<string[]> {
  const params = Array.from({ length: paramCount(sql) }, () => null);
  const { results } = await db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .bind(...params)
    .all<{ detail: string }>();
  return results.map((r) => r.detail);
}

const cases = Object.entries(MODULES).flatMap(([mod, m]) =>
  Object.entries(m.__test__.queries as Record<string, string>).map(
    ([name, sql]) => [`${mod}.${name}`, sql] as const,
  ),
);

// Only SELECT-shaped statements have a read plan. A plain INSERT ... VALUES reads nothing.
const reads = cases.filter(([, sql]) => /\bSELECT\b/.test(sql) && !/^SELECT 1 AS ok$/.test(sql));

/**
 * Plan steps that read a whole table. "SCAN t" or "SCAN t USING INDEX i" (a full index walk) are
 * both full reads of a table. "SCAN CONSTANT ROW" and subquery/CTE scans are not table reads, and
 * neither is the scan of `json_each(?N)`: it walks the JSON list bound to the statement (WP7's
 * claim batch inserts one slot_claims row per cell of a bound list), not a table. Only an alias
 * the statement gives json_each(?N) is exempt.
 */
function tableScans(sql: string, steps: string[]): string[] {
  const lists = new Set([...sql.matchAll(/json_each\(\?\d+\)\s+(\w+)/g)].map((m) => m[1]));
  return steps.filter((s) => {
    if (!/^SCAN (?!CONSTANT ROW)/.test(s)) return false;
    const m = /^SCAN (\w+) VIRTUAL TABLE INDEX \d+:/.exec(s);
    return !(m && lists.has(m[1]));
  });
}

describe("AC-3.1: every query uses an index", () => {
  it("collects the queries", () => {
    expect(reads.length).toBeGreaterThanOrEqual(20);
  });

  it("paramCount follows SQLite numbering", () => {
    expect(paramCount("SELECT ? , ?")).toBe(2);
    expect(paramCount("SELECT ?, ?, ?2, ?")).toBe(3);
    expect(paramCount("SELECT ?1 WHERE x = ?2 AND y = ?1")).toBe(2);
    expect(paramCount("SELECT '?' , ?")).toBe(1);
  });

  // A query numbers all its parameters (?N) or none: mixing bare ? with ?N makes bind order a
  // puzzle (SQLite gives a bare ? the largest number so far plus one).
  it.each(cases)("%s does not mix bare and numbered parameters", (_name, sql) => {
    const s = sql.replace(/'(?:[^']|'')*'/g, "''");
    expect(/\?(?!\d)/.test(s) && /\?\d/.test(s)).toBe(false);
  });

  it("the mixed-parameter detector bites", () => {
    const mixed = (s: string) => /\?(?!\d)/.test(s) && /\?\d/.test(s);
    expect(mixed("SELECT ? WHERE a = ?2")).toBe(true);
    expect(mixed("SELECT ?1 WHERE a = ?2")).toBe(false);
    expect(mixed("SELECT ? WHERE a = ?")).toBe(false);
  });

  it.each(reads)("%s", async (_name, sql) => {
    const steps = await plan(sql);
    expect(steps.length).toBeGreaterThan(0);
    expect(tableScans(sql, steps), steps.join("\n")).toEqual([]);
  });

  it("the json_each exemption is narrow: only the alias of json_each(?N) may be scanned", async () => {
    const sql = "SELECT j.value FROM bookings b, json_each(?1) j WHERE b.booker_email = j.value";
    const steps = await plan(sql);
    // The bound list is scanned (allowed); bookings has no index on booker_email (a table scan).
    expect(tableScans(sql, steps).join("\n")).toMatch(/^SCAN b/);
    expect(tableScans("SELECT 1", ["SCAN j VIRTUAL TABLE INDEX 1:"])).toEqual([
      "SCAN j VIRTUAL TABLE INDEX 1:",
    ]);
  });

  it("the bookings page reads its rows in index order (no sort)", async () => {
    const steps = await plan(bookings.__test__.queries.page);
    expect(steps.join("\n")).toContain("idx_bookings_org_page");
    expect(steps.join("\n")).not.toContain("TEMP B-TREE");
  });

  it("the live seat count uses the live index", async () => {
    const steps = (await plan(occurrences.__test__.queries.seats)).join("\n");
    expect(steps).toContain("idx_occurrences_session_start");
    expect(steps).toContain("idx_bookings_occurrence_live");
  });

  it("the detector fails a full scan", async () => {
    const steps = await plan("SELECT id FROM bookings WHERE booker_email = ?");
    expect(steps.some((s) => /^SCAN /.test(s))).toBe(true);
  });
});
