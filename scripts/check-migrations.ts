// Copyright 1822 LACROSSE LLC
// Check 4: all migrations apply to an empty D1 and to the current staging schema, and no
// migration drops or renames a column/table that src/ reads.
// Flags: --dir <migrations dir> --src <src dir> --local-only
//   --local-only skips the staging schema check. Only the npm script passes it; CI never does.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
function destructiveNames(sql: string): string[] {
  const clean = sql.replace(/--.*$/gm, "");
  const names: string[] = [];
  const patterns = [
    /DROP\s+COLUMN\s+["`[]?(\w+)/gi,
    /RENAME\s+COLUMN\s+["`[]?(\w+)/gi,
    /DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?["`[]?(\w+)/gi,
  ];
  for (const re of patterns) for (const m of clean.matchAll(re)) if (m[1]) names.push(m[1]);
  return names;
}

function checkDrops(): string[] {
  const srcText = walk(srcDir)
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");
  const problems: string[] = [];
  for (const f of sqlFiles) {
    for (const name of destructiveNames(readFileSync(join(dir, f), "utf8"))) {
      if (new RegExp(`\\b${name}\\b`).test(srcText)) {
        problems.push(`${f}: drops/renames "${name}" which is read in ${srcDir}/`);
      }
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

function applyToEmptyLocal(): void {
  const tmp = mkdtempSync(join(tmpdir(), "laxcal-mig-"));
  try {
    wrangler(["d1", "migrations", "apply", "DB", "--local", "--persist-to", tmp]);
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
