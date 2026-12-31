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
  batch(statements: SqlStatement[]): Promise<{ meta: { changes: number } }[]>;
}
