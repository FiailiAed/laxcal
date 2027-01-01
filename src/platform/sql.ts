// Copyright 1822 LACROSSE LLC
// The SQL database as src/db sees it: a small structural subset of the D1 binding API.
// No Cloudflare type is named here (CF3), so src/db depends only on this file. `database(env)` in
// ./database.ts returns the D1 binding typed as `Sql`; the compiler checks that D1 fits it.
// D1 API: https://developers.cloudflare.com/d1/worker-api/prepared-statements/

/** Values src/db binds. Instants and money are integers, everything else is text or NULL. */
export type SqlValue = string | number | null;

export interface SqlStatement {
  bind(...values: SqlValue[]): SqlStatement;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta: { changes: number } }>;
}

export interface Sql {
  prepare(query: string): SqlStatement;
  /** D1 runs a batch as one transaction: a failing statement rolls back the whole batch. */
  batch(statements: SqlStatement[]): Promise<{ results?: unknown[]; meta: { changes: number } }[]>;
}

declare const DB_HANDLE: unique symbol;

/**
 * The database as code outside src/db holds it: an opaque handle with no methods, so a route
 * cannot call `.prepare` or `.batch` on it (AC-3.2, SEC4). The compiler enforces this for the
 * handle only: `c.env.DB` (the raw binding) is still reachable from a route, and the text-scan test
 * tests/unit/node/sql-outside-db.test.ts is what fails `.prepare`/`.batch` calls there. Only
 * src/db/handle.ts turns it back into `Sql`, and tests/unit/node/sql-outside-db.test.ts fails any
 * import of that file from outside src/db.
 */
export type Db = { readonly [DB_HANDLE]: "laxcal-db" };
