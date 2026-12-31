// Copyright 1822 LACROSSE LLC
// AC-3.2, the handle half: code outside src/db holds an opaque `Db` with no methods. (The raw
// `c.env.DB` binding is still reachable; sql-outside-db.test.ts scans for SQL calls on it.) `npm run
// typecheck` fails if `@ts-expect-error` below stops being needed, i.e. if Db ever exposes SQL.
import { expect, it } from "vitest";
import type { Db } from "../../../src/platform/sql.ts";

it("Db exposes neither prepare nor batch", () => {
  const misuse = (db: Db) => {
    // @ts-expect-error Db has no prepare
    db.prepare("x");
    // @ts-expect-error Db has no batch
    db.batch([]);
  };
  expect(typeof misuse).toBe("function");
});
