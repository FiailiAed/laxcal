// Copyright 1822 LACROSSE LLC
// Writes tests/fixtures/budget/<name>.sql from the builders, for the `fixtureSql` hook of
// scripts/pages.ts (applied to the LOCAL D1 only by scripts/budget.ts).
// Run: node --experimental-strip-types tests/fixtures/db/write-sql.ts
// tests/unit/node/fixtures-sql.test.ts fails when a committed file differs from its builder.
import { mkdirSync, writeFileSync } from "node:fs";
import { BUDGET_FIXTURES } from "./budget.ts";
import { toSql } from "./core.ts";

export const SQL_DIR = "tests/fixtures/budget";

mkdirSync(SQL_DIR, { recursive: true });
for (const [name, build] of Object.entries(BUDGET_FIXTURES)) {
  writeFileSync(`${SQL_DIR}/${name}.sql`, toSql(build()));
  console.log(`wrote ${SQL_DIR}/${name}.sql`);
}
