// Copyright 1822 LACROSSE LLC
// The one place the opaque `Db` handle becomes `Sql` again. Only src/db imports this file
// (tests/unit/node/sql-outside-db.test.ts fails any other importer).
import type { Db, Sql } from "../platform/sql.ts";

export function unwrap(db: Db): Sql {
  return db as unknown as Sql;
}
