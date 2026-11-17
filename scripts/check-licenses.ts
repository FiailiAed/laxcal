// Copyright 1822 LACROSSE LLC
// Check 9 (second half): every installed package has an allowlisted license.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const ALLOW = new Set([
  "MIT",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "Apache-2.0",
  "0BSD",
  "BlueOak-1.0.0",
  "CC0-1.0",
  "CC-BY-4.0",
  "Python-2.0",
  "MPL-2.0",
]);

/** Simple SPDX: `A OR B` passes if any alternative passes; `AND` needs all. No nesting beyond parens. */
export function allowed(expr: string): boolean {
  const e = expr.replace(/[()]/g, " ").trim();
  return e
    .split(/\s+OR\s+/i)
    .some((alt) => alt.split(/\s+AND\s+/i).every((l) => ALLOW.has(l.trim())));
}

function licenseOf(pkg: Record<string, unknown>): string {
  const l = pkg.license;
  if (typeof l === "string") return l;
  if (l && typeof l === "object" && typeof (l as { type?: unknown }).type === "string") {
    return (l as { type: string }).type;
  }
  if (Array.isArray(pkg.licenses)) {
    return pkg.licenses.map((x: { type?: string }) => x.type ?? "UNKNOWN").join(" OR ");
  }
  return "UNKNOWN";
}

function packages(root: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(root)) {
    if (name.startsWith(".")) continue;
    const p = join(root, name);
    if (name.startsWith("@")) out.push(...packages(p));
    else out.push(p);
  }
  return out;
}

const bad: string[] = [];
let count = 0;
for (const p of packages("node_modules")) {
  let pkg: Record<string, unknown>;
  try {
    pkg = JSON.parse(readFileSync(join(p, "package.json"), "utf8"));
  } catch {
    continue;
  }
  count++;
  const lic = licenseOf(pkg);
  if (!allowed(lic)) bad.push(`${pkg.name}@${pkg.version}: ${lic}`);
}
if (bad.length > 0) {
  console.error("FAIL: licenses outside the allowlist:");
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log(`OK: ${count} installed packages, all licenses on the allowlist`);
