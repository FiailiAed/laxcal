// Copyright 1822 LACROSSE LLC
// O3: every .ts/.tsx under src/ and scripts/ carries the copyright line (except generated types).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const LINE = "Copyright 1822 LACROSSE LLC";

function walk(d: string): string[] {
  return readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const missing = ["src", "scripts"]
  .flatMap(walk)
  .filter((f) => /\.tsx?$/.test(f) && !f.endsWith("worker-configuration.d.ts"))
  .filter((f) => !readFileSync(f, "utf8").includes(LINE));

if (missing.length > 0) {
  for (const f of missing) console.error(`FAIL: missing "${LINE}": ${f}`);
  process.exit(1);
}
console.log("OK: copyright line present");
