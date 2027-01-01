// Copyright 1822 LACROSSE LLC
// Check 4: all migrations apply to an empty D1 and to the current staging schema, and no
// migration drops or renames a column/table that src/ reads.
// Flags: --dir <migrations dir> --src <src dir> --base <git ref, default origin/main> --local-only
// First of all, no migration already on the base branch may be modified or deleted
// (scripts/lib/released-migrations.ts, WP7 review S-A).
//   --local-only skips the staging schema check. Only the npm script passes it; CI never does.
//
// Primary detector: the schema DIFF. Every migration is executed in order in a throwaway local D1
// and the (table, column) list is read before and after each file. A column that disappears is a
// removal (dropped or renamed) and fails if src names it; a table that disappears always fails
// closed for a human. Secondary detector: the SQL text patterns below, unioned with the diff.
//
// Scope: this guards against ACCIDENTAL removals. A migration written to deceive it is caught by
// code-owner review of migrations/, not by this script.
//
// Residual limitations:
//  - Only names are compared. A file that drops and re-adds a column with the same name, or
//    changes its type, passes even though data is lost. Same class: a rename that reuses a name
//    within one migration (used_col renamed away, another column renamed to used_col) passes.
//  - Tables only: views, indexes and triggers are not diffed.
//  - Runs on an EMPTY database, so data-dependent failures are not seen here; the diff also does
//    not run against the staging schema (the staging step below only checks that migrations apply).
//  - "src reads a column" is a case-insensitive whole-word text match over src/**/*.ts(x); a
//    name built at runtime (string concatenation) is missed.
//  - The diff uses `wrangler d1 execute --file` on all files concatenated; `migrations apply` (run
//    separately, below) is the proof that they apply as migrations.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkReleased } from "./lib/released-migrations.ts";

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
}
const dir = arg("--dir", "migrations");
const srcDir = arg("--src", "src");
const localOnly = process.argv.includes("--local-only");

function walk(d: string): string[] {
  return readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const sqlFiles = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

// (b) destructive statements whose target is read by src/.
// The patterns run over two comment-stripped copies and the findings are unioned:
//  - naive: regex stripping, which wrongly eats real SQL after a '--' or '/*' inside a literal;
//  - quote-aware: skips '...', "...", `...` and [...] before looking for comments.
// Text is dropped only when BOTH call it a comment, so a stripper mistake can only add findings
// (false positives, the safe direction). The raw text is not used: it would fail every migration
// that merely mentions a destructive statement in a comment.
function stripCommentsNaive(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/--.*$/gm, " ");
}

const CLOSE: Record<string, string> = { "'": "'", '"': '"', "`": "`", "[": "]" };

function stripCommentsQuoteAware(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const c = sql[i] ?? "";
    const close = CLOSE[c];
    if (close) {
      // SQLite has no backslash escapes; a doubled quote ('') closes and reopens, same result.
      const end = sql.indexOf(close, i + 1);
      const stop = end < 0 ? sql.length : end + 1;
      out += sql.slice(i, stop);
      i = stop;
    } else if (sql.startsWith("--", i)) {
      const end = sql.indexOf("\n", i);
      out += " ";
      i = end < 0 ? sql.length : end;
    } else if (sql.startsWith("/*", i)) {
      const end = sql.indexOf("*/", i + 2);
      out += " ";
      i = end < 0 ? sql.length : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function variants(sql: string): string[] {
  return [stripCommentsNaive(sql), stripCommentsQuoteAware(sql)];
}

// SQLite accepts "x", `x`, [x] and 'x' as identifier quoting.
const Q = "[\"'`\\[]?";
const NAME = `${Q}(\\w+)`;
// A table may carry a schema prefix: main.widget, "main"."widget".
const TABLE = `(?:${Q}\\w+${Q}\\s*\\.\\s*)?${NAME}`;
// COLUMN is optional in SQLite (`DROP used_col`, `RENAME used_col TO x`). The lookahead keeps
// `DROP TABLE|INDEX|VIEW|TRIGGER` from being read as a column called TABLE.
const COLUMN_PATTERNS = [
  new RegExp(`\\bDROP\\s+(?!(?:TABLE|INDEX|VIEW|TRIGGER)\\b)(?:COLUMN\\s+)?${NAME}`, "gi"),
  new RegExp(`\\bRENAME\\s+(?:COLUMN\\s+)?${NAME}\\s+TO\\b`, "gi"),
  // Renaming a table that src reads breaks it the same way.
  new RegExp(`\\bALTER\\s+TABLE\\s+${TABLE}\\s+RENAME\\s+TO\\b`, "gi"),
];
const DROP_TABLE = new RegExp(`\\bDROP\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?${TABLE}`, "gi");

function destructiveNames(sql: string): string[] {
  const names = new Set<string>();
  for (const text of variants(sql))
    for (const re of COLUMN_PATTERNS) for (const m of text.matchAll(re)) if (m[1]) names.add(m[1]);
  return [...names];
}

function dropTables(sql: string): string[] {
  const names = new Set<string>();
  for (const text of variants(sql))
    for (const m of text.matchAll(DROP_TABLE)) names.add(m[1] ?? "?");
  return [...names];
}

const srcText = walk(srcDir)
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => readFileSync(f, "utf8"))
  .join("\n");

function srcReads(name: string): boolean {
  return new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(srcText);
}

function checkDrops(): string[] {
  const problems: string[] = [];
  for (const f of sqlFiles) {
    const sql = readFileSync(join(dir, f), "utf8");
    for (const name of destructiveNames(sql)) {
      if (srcReads(name)) {
        problems.push(`${f}: drops/renames "${name}" which is read in ${srcDir}/`);
      }
    }
    // FAIL CLOSED: a table rebuild (create new, copy, DROP TABLE old, rename) can hide a dropped
    // column from the patterns above, so any DROP TABLE needs a human to confirm it.
    for (const t of dropTables(sql)) {
      problems.push(
        `${f}: DROP TABLE "${t}": a human must confirm no column src reads is lost in the rebuild`,
      );
    }
  }
  return problems;
}

function wrangler(args: string[]): string {
  return execFileSync("npx", ["wrangler", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Wrangler has no flag for the migrations folder, so --dir gets a throwaway config pointing at it. */
function configFor(tmp: string): string {
  if (dir === "migrations") return "wrangler.jsonc";
  const path = join(tmp, "wrangler.jsonc");
  writeFileSync(
    path,
    JSON.stringify({
      name: "migration-check",
      compatibility_date: "2026-11-16",
      d1_databases: [
        {
          binding: "DB",
          database_name: "migration-check",
          database_id: "00000000-0000-0000-0000-000000000000",
          migrations_dir: resolve(dir),
        },
      ],
    }),
  );
  return path;
}

// Verified against local D1 (wrangler 4.163.0): `d1 execute --local --json --file` returns one
// result object per statement, and pragma_table_xinfo() is accepted. Each snapshot starts with a
// marker row so it can be told apart from SELECTs inside the migrations themselves. The marker is
// random per run, so a migration cannot forge a snapshot row; one swallowed by an open comment
// then trips the snapshot count check.
const SNAP = `#laxcal-snapshot-${randomUUID()}`;
const SCHEMA_QUERY =
  `SELECT '${SNAP}' AS tbl, '' AS col UNION ALL ` +
  // table_xinfo, not table_info: it also lists generated and hidden columns (verified in local D1).
  "SELECT m.name AS tbl, p.name AS col FROM sqlite_master m JOIN pragma_table_xinfo(m.name) p " +
  // substr(), not LIKE: in LIKE '_' is a wildcard, so '_cf_%' would also skip e.g. xcfwidget.
  "WHERE m.type='table' AND substr(m.name, 1, 7) <> 'sqlite_' AND substr(m.name, 1, 4) <> '_cf_' " +
  "AND m.name <> 'd1_migrations';";

type Schema = Map<string, Set<string>>;

function snapshots(output: string): Schema[] {
  const results = JSON.parse(output) as { results?: { tbl?: unknown; col?: unknown }[] }[];
  const snaps: Schema[] = [];
  for (const r of results) {
    const rows = r.results ?? [];
    if (rows[0]?.tbl !== SNAP) continue;
    const s: Schema = new Map();
    for (const row of rows.slice(1)) {
      const t = String(row.tbl).toLowerCase();
      if (!s.has(t)) s.set(t, new Set());
      s.get(t)?.add(String(row.col).toLowerCase());
    }
    snaps.push(s);
  }
  return snaps;
}

/** Removals found by executing each migration in an empty local D1 and diffing the schema. */
function schemaDiff(): string[] {
  const tmp = mkdtempSync(join(tmpdir(), "laxcal-diff-"));
  try {
    const parts = [SCHEMA_QUERY];
    // The newline before ';' closes a trailing `--` comment; an empty statement is harmless.
    for (const f of sqlFiles) parts.push(readFileSync(join(dir, f), "utf8"), "\n;", SCHEMA_QUERY);
    const file = join(tmp, "all.sql");
    writeFileSync(file, parts.join("\n"));
    const out = wrangler([
      "d1",
      "execute",
      "DB",
      "--local",
      "--config",
      configFor(tmp),
      "--persist-to",
      join(tmp, "state"),
      "--json",
      "--file",
      file,
    ]);
    const snaps = snapshots(out);
    // FAIL CLOSED: a missing snapshot (e.g. an unterminated comment swallowed one) means the
    // diff cannot be trusted.
    if (snaps.length !== sqlFiles.length + 1) {
      return [
        `schema diff: expected ${sqlFiles.length + 1} schema snapshots, got ${snaps.length}; a human must confirm`,
      ];
    }
    const problems: string[] = [];
    sqlFiles.forEach((f, i) => {
      const before = snaps[i] as Schema;
      const after = snaps[i + 1] as Schema;
      for (const [table, cols] of before) {
        const now = after.get(table);
        if (!now) {
          problems.push(
            `${f}: table "${table}" disappears (dropped or renamed): a human must confirm no column src reads is lost`,
          );
          continue;
        }
        for (const c of cols) {
          if (!now.has(c) && srcReads(c)) {
            problems.push(
              `${f}: column "${table}.${c}" disappears (schema diff) and "${c}" is read in ${srcDir}/`,
            );
          }
        }
      }
    });
    return problems;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function applyToEmptyLocal(): void {
  const tmp = mkdtempSync(join(tmpdir(), "laxcal-mig-"));
  try {
    wrangler([
      "d1",
      "migrations",
      "apply",
      "DB",
      "--local",
      "--config",
      configFor(tmp),
      "--persist-to",
      join(tmp, "state"),
    ]);
    console.log("OK: migrations apply to an empty local D1");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// (c) UNVERIFIED end to end: needs the staging account. The export flags (--remote, --no-data,
// --no-schema, --table, --output) are confirmed in `wrangler d1 export --help` (4.163.0) and
// https://developers.cloudflare.com/workers/wrangler/commands/d1/ . The approach (schema export +
// d1_migrations rows replayed into a local D1, then apply the new migrations) has not run.
function applyToStagingSchema(): void {
  const tmp = mkdtempSync(join(tmpdir(), "laxcal-stg-"));
  try {
    const schema = join(tmp, "schema.sql");
    const applied = join(tmp, "applied.sql");
    wrangler([
      "d1",
      "export",
      "DB",
      "--remote",
      "--env",
      "staging",
      "--no-data",
      "--output",
      schema,
    ]);
    wrangler([
      "d1",
      "export",
      "DB",
      "--remote",
      "--env",
      "staging",
      "--no-schema",
      "--table",
      "d1_migrations",
      "--output",
      applied,
    ]);
    const state = join(tmp, "state");
    wrangler(["d1", "execute", "DB", "--local", "--persist-to", state, "--file", schema]);
    wrangler(["d1", "execute", "DB", "--local", "--persist-to", state, "--file", applied]);
    wrangler(["d1", "migrations", "apply", "DB", "--local", "--persist-to", state]);
    console.log("OK: migrations apply to the current staging schema");
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

try {
  const released = checkReleased(dir, arg("--base", "origin/main"));
  if (!released.ran) console.log(`SKIPPED released-migration check: ${released.reason}`);
  else if (released.problems.length > 0) {
    for (const p of released.problems) console.error(`FAIL: ${p}`);
    process.exit(1);
  } else console.log(`OK: no migration on the base branch is modified or deleted`);
  // Union of the secondary text patterns and the primary schema diff.
  const problems = checkDrops();
  try {
    problems.push(...schemaDiff());
  } catch (e) {
    const err = e as { stderr?: string; stdout?: string; message?: string };
    problems.push(
      `schema diff could not run: ${err.stderr || err.stdout || err.message || String(e)}`,
    );
  }
  if (problems.length > 0) {
    for (const p of problems) console.error(`FAIL: ${p}`);
    process.exit(1);
  }
  applyToEmptyLocal();
  if (!localOnly) {
    if (!process.env.CLOUDFLARE_API_TOKEN) {
      console.error("NOT RUN: staging schema check needs Cloudflare secrets (H0.2)");
      process.exit(1);
    }
    applyToStagingSchema();
  } else {
    console.log("SKIPPED staging schema check (--local-only)");
  }
} catch (e) {
  const err = e as { stderr?: string; stdout?: string; message?: string };
  console.error(`FAIL: ${err.stderr || err.stdout || err.message || String(e)}`);
  process.exit(1);
}
