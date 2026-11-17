// Copyright 1822 LACROSSE LLC
// Check 4: all migrations apply to an empty D1 and to the current staging schema, and no
// migration drops or renames a column/table that src/ reads.
// Flags: --dir <migrations dir> --src <src dir> --local-only
//   --local-only skips the staging schema check. Only the npm script passes it; CI never does.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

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

function checkDrops(): string[] {
  const srcText = walk(srcDir)
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");
  const problems: string[] = [];
  for (const f of sqlFiles) {
    const sql = readFileSync(join(dir, f), "utf8");
    for (const name of destructiveNames(sql)) {
      if (new RegExp(`\\b${name}\\b`, "i").test(srcText)) {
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
  const problems = checkDrops();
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
  const err = e as { stderr?: string; message?: string };
  console.error(`FAIL: ${err.stderr ?? err.message ?? String(e)}`);
  process.exit(1);
}
