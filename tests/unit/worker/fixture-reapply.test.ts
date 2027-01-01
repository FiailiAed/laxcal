// Copyright 1822 LACROSSE LLC
// WP7 review S4: the CI preview job applies the public budget fixtures to the preview D1 on every
// run. After someone books on the preview, applying a fixture again must still work: the generated
// SQL deletes the booking, its claims, occurrence, ledger and rate rows first.
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { createApp } from "../../../src/index.ts";
import { BOOK_PAGE_START, bookPageFixture } from "../../fixtures/db/budget.ts";
import { FIXTURE_NOW, toSql } from "../../fixtures/db/core.ts";
import { rawSql } from "../../fixtures/db/raw.ts";

/** Runs a generated fixture file, statement by statement, in one batch. */
async function apply(sql: string): Promise<void> {
  const statements = sql
    .split(/;\n/)
    .map((s) => s.replace(/^--.*$/gm, "").trim())
    .filter((s) => s.length > 0);
  await rawSql.batch(statements.map((s) => rawSql.prepare(s)));
}

const count = async (table: string) =>
  (await rawSql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;

it("a fixture applies again after a booking was made on it", async () => {
  const sql = toSql(bookPageFixture());
  await apply(sql);
  const app = createApp({
    fetch: () => {
      throw new Error("no outbound calls");
    },
    now: () => FIXTURE_NOW - 86_400,
    sleep: async () => {},
  });
  const path = `/fx-book-page/fx-session-00/book`;
  const page = await (await app.request(`${path}?start=${BOOK_PAGE_START}`, {}, env)).text();
  const token = /name="_token" value="([^"]+)"/.exec(page)?.[1] ?? "";
  const res = await app.request(
    path,
    {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "CF-Connecting-IP": "192.0.2.10",
      },
      body: new URLSearchParams({
        start: String(BOOK_PAGE_START),
        _token: token,
        name: "Preview Tester",
        email: "preview@example.com",
        phone: "",
        athlete: "Sam",
        website: "",
      }),
    },
    env,
  );
  expect(res.status).toBe(303);
  for (const t of ["bookings", "occurrences", "slot_claims", "booking_effects", "hold_rate_log"])
    expect(await count(t), t).toBeGreaterThan(0);

  await apply(sql); // would fail on a foreign key without the dependent deletes
  for (const t of ["bookings", "occurrences", "slot_claims", "booking_effects", "hold_rate_log"])
    expect(await count(t), t).toBe(0);
  expect(
    await rawSql
      .prepare("SELECT COUNT(*) AS n FROM session_types WHERE slug = 'fx-session-00'")
      .first(),
  ).toEqual({ n: 1 });
});
