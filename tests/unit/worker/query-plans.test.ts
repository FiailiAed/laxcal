// Copyright 1822 LACROSSE LLC
// AC-3.1: an index serves every query in src/db. Each query is planned by the real local D1 with
// EXPLAIN QUERY PLAN, and no step may be a full SCAN of a table: every table access is a SEARCH
// on an index or primary key. (tests/unit/node/db-modules.test.ts checks that every src/db module
// with queries is imported here.)
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import * as admin from "../../../src/db/admin.ts";
import * as availability from "../../../src/db/availability.ts";
import * as bookings from "../../../src/db/bookings.ts";
import * as health from "../../../src/db/health.ts";
import * as occurrences from "../../../src/db/occurrences.ts";
import * as organizations from "../../../src/db/organizations.ts";
import * as sessionTypes from "../../../src/db/session-types.ts";
import * as users from "../../../src/db/users.ts";
import { database } from "../../../src/platform/database.ts";

const db = database(env);

const MODULES = {
  admin,
  availability,
  bookings,
  health,
  occurrences,
  organizations,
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
  Object.entries(m.queries).map(([name, sql]) => [`${mod}.${name}`, sql] as const),
);

// Only SELECT-shaped statements have a read plan. A plain INSERT ... VALUES reads nothing.
const reads = cases.filter(([, sql]) => /\bSELECT\b/.test(sql) && !/^SELECT 1 AS ok$/.test(sql));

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

  it.each(reads)("%s", async (_name, sql) => {
    const steps = await plan(sql);
    expect(steps.length).toBeGreaterThan(0);
    // "SCAN t" or "SCAN t USING INDEX i" (a full index walk) are both full reads of a table.
    // "SCAN CONSTANT ROW" and subquery/CTE scans are not table reads.
    const scans = steps.filter((s) => /^SCAN (?!CONSTANT ROW)/.test(s));
    expect(scans, steps.join("\n")).toEqual([]);
  });

  it("the bookings page reads its rows in index order (no sort)", async () => {
    const steps = await plan(bookings.queries.page);
    expect(steps.join("\n")).toContain("idx_bookings_org_page");
    expect(steps.join("\n")).not.toContain("TEMP B-TREE");
  });

  it("the live seat count uses the live index", async () => {
    const steps = (await plan(occurrences.queries.seats)).join("\n");
    expect(steps).toContain("idx_occurrences_session_start");
    expect(steps).toContain("idx_bookings_occurrence_live");
  });

  it("the detector fails a full scan", async () => {
    const steps = await plan("SELECT id FROM bookings WHERE booker_email = ?");
    expect(steps.some((s) => /^SCAN /.test(s))).toBe(true);
  });
});
