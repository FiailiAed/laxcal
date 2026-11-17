// Copyright 1822 LACROSSE LLC
import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";

const run = (args: string[]) =>
  spawnSync("node", ["--experimental-strip-types", "scripts/check-migrations.ts", ...args], {
    encoding: "utf8",
  });

it("accepts a clean migrations folder", () => {
  const r = run(["--local-only", "--dir", "tests/fixtures/migrations-ok"]);
  expect(r.status, r.stderr).toBe(0);
}, 60_000);

it("rejects a migration that drops a column src reads", () => {
  const r = run([
    "--local-only",
    "--dir",
    "tests/fixtures/migrations-drop",
    "--src",
    "tests/fixtures/src-reads-used_col",
  ]);
  expect(r.status).toBe(1);
  expect(r.stderr).toContain("used_col");
}, 60_000);

it("without --local-only and without a token prints NOT RUN and fails", () => {
  const r = spawnSync(
    "node",
    [
      "--experimental-strip-types",
      "scripts/check-migrations.ts",
      "--dir",
      "tests/fixtures/migrations-ok",
    ],
    { encoding: "utf8", env: { ...process.env, CLOUDFLARE_API_TOKEN: "" } },
  );
  expect(r.status).toBe(1);
  expect(r.stderr).toContain("NOT RUN: staging schema check needs Cloudflare secrets (H0.2)");
}, 60_000);
