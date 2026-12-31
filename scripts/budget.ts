// Copyright 1822 LACROSSE LLC
// Check 5: render every route with its fixture, Brotli q4 (D24), fail above 14,000 bytes.
// Brotli q11 is report only.
// Needs a running `wrangler dev` at BASE_URL (default http://localhost:8787).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { evaluate, formatTable, measure, type Row } from "./lib/budget-core.ts";
import { pages } from "./pages.ts";

const base = process.env.BASE_URL ?? "http://localhost:8787";
const remote = process.env.BUDGET_FIXTURES_REMOTE === "1";

function applyFixture(file: string): void {
  if (remote) throw new Error("Fixtures are applied to the local D1 only (SEC9).");
  execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--file", file], {
    stdio: "inherit",
  });
}

async function main(): Promise<number> {
  if (pages.length === 0) {
    writeFileSync("budget-report.json", "[]\n");
    writeFileSync("budget-table.md", "No pages registered\n");
    console.log("No pages registered");
    return 0;
  }
  const rows: Row[] = [];
  for (const p of pages) {
    if (p.fixtureSql) applyFixture(p.fixtureSql);
    const res = await fetch(base + p.path);
    if (!res.ok) throw new Error(`${p.path} returned ${res.status}`);
    rows.push({ name: p.name, path: p.path, ...measure(await res.text()) });
  }
  let mainRows: Row[] = [];
  try {
    mainRows = JSON.parse(readFileSync("main-budget-report.json", "utf8")) as Row[];
  } catch {
    // No baseline from main yet.
  }
  const table = formatTable(rows, mainRows);
  writeFileSync("budget-report.json", `${JSON.stringify(rows, null, 2)}\n`);
  writeFileSync("budget-table.md", table);
  console.log(table);
  const { failures, warnings } = evaluate(rows);
  for (const w of warnings) console.warn(`WARN: ${w}`);
  for (const f of failures) console.error(`FAIL: ${f}`);
  return failures.length > 0 ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
