// Copyright 1822 LACROSSE LLC
// The AC-6.4 timing test is left out of the default run (vitest.config.ts, project "perf"). This
// test fails if that ever turns into a silent skip: CI check 3 and `npm run test:perf` must still
// run it, and the file must still exist.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const PERF_FILE = "tests/unit/worker/availability-perf.test.ts";

describe("AC-6.4 timing test stays wired up", () => {
  it("the perf file exists and the config names it in the perf project and the workers exclude", () => {
    expect(existsSync(PERF_FILE)).toBe(true);
    const config = readFileSync("vitest.config.ts", "utf8");
    expect(config).toContain(`const PERF_FILE = "${PERF_FILE}";`);
    expect(config).toMatch(/exclude: \[PERF_FILE\]/);
    expect(config).toMatch(/name: "perf", include: \[PERF_FILE\]/);
  });

  it("npm run test:perf runs the perf project", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["test:perf"]).toBe("vitest run --project perf --maxWorkers=1");
    expect(pkg.scripts.test).toBe("vitest run --coverage");
  });

  it("CI check 3 runs the perf project after npm test, in the same job", () => {
    const ci = readFileSync(".github/workflows/ci.yml", "utf8");
    const job = ci.slice(ci.indexOf("  unit:\n"), ci.indexOf("\n  migrations:"));
    expect(job).toContain("name: 3 unit");
    const unit = job.indexOf("- run: npm test");
    const perf = job.indexOf("npx vitest run --project perf --maxWorkers=1");
    expect(unit).toBeGreaterThan(0);
    expect(perf).toBeGreaterThan(unit);
  });
});
