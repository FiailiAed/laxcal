// Copyright 1822 LACROSSE LLC
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");

it("primer is at most 600 words and names the 8 commands", () => {
  const text = read("docs/cloudflare-primer.md");
  expect(text.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(600);
  for (const c of [
    "wrangler dev",
    "wrangler deploy",
    "wrangler secret put",
    "wrangler tail",
    "wrangler d1 create",
    "wrangler d1 migrations create",
    "wrangler d1 migrations apply",
    "wrangler d1 execute",
  ]) {
    expect(text, c).toContain(c);
  }
  for (const w of ["Worker", "Binding", "D1", "Cron Trigger", "Queue"]) expect(text).toContain(w);
});

it("README setup block has at most 5 lines", () => {
  const m = read("README.md").match(/## Local setup\s+```sh\n([\s\S]*?)```/);
  expect(m).not.toBeNull();
  const lines = (m?.[1] ?? "").split("\n").filter(Boolean);
  expect(lines.length).toBeLessThanOrEqual(5);
});

it("ci.yml has the ten check job names", () => {
  const ci = read(".github/workflows/ci.yml");
  for (const n of [
    "1 types+lint",
    "2 gitleaks",
    "3 unit",
    "4 migrations",
    "5 budget",
    "preview",
    "6 e2e",
    "7 axe",
    "8 lighthouse",
    "9 audit+licenses",
  ]) {
    expect(ci, n).toContain(`name: ${n}`);
  }
});
