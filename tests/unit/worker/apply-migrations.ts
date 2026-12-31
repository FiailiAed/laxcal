// Copyright 1822 LACROSSE LLC
/// <reference types="@cloudflare/vitest-plugin/types" />
// Setup file: applies migrations/ to the local test D1 before the Workers tests run.
// applyD1Migrations only applies migrations not yet recorded in d1_migrations, so running it more
// than once is safe. https://github.com/cloudflare/workers-sdk/tree/main/fixtures/vitest-plugin-examples/d1
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";

const bindings = env as unknown as { DB: D1Database; TEST_MIGRATIONS: D1Migration[] };
await applyD1Migrations(bindings.DB, bindings.TEST_MIGRATIONS);
