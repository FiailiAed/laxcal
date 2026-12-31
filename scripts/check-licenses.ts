// Copyright 1822 LACROSSE LLC
// Check 9 (second half): every package in package-lock.json (including nested installs and
// platform-specific optional ones) has an allowlisted license. Unknown licenses fail.
// D17: packages marked `"dev": true` in the lockfile may also use LGPL (DEV_ONLY_ALLOW).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { allowedFor, isDevOnly } from "./lib/licenses.ts";

type Entry = { version?: string; license?: unknown; licenses?: unknown; link?: boolean };

function licenseOf(pkg: Entry): string {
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

const lock = JSON.parse(readFileSync("package-lock.json", "utf8")) as {
  packages: Record<string, Entry>;
};

const bad: string[] = [];
let count = 0;
for (const [path, entry] of Object.entries(lock.packages)) {
  if (path === "" || entry.link) continue;
  count++;
  let lic = licenseOf(entry);
  if (lic === "UNKNOWN") {
    // Fall back to the installed package.json (the lockfile can omit the field).
    const installed = join(path, "package.json");
    if (existsSync(installed)) {
      lic = licenseOf(JSON.parse(readFileSync(installed, "utf8")) as Entry);
    }
  }
  const dev = isDevOnly(entry);
  if (!allowedFor(lic, dev)) {
    bad.push(`${path}@${entry.version ?? "?"}: ${lic} ${dev ? "(dev-only)" : "(ships)"}`);
  }
}
if (bad.length > 0) {
  console.error("FAIL: licenses outside the allowlist:");
  for (const b of bad) console.error(`  ${b}`);
  process.exit(1);
}
console.log(
  `OK: ${count} lockfile packages, all licenses on the allowlist (dev-only: plus LGPL, D17)`,
);
