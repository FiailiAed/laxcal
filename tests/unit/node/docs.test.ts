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

it("README setup block has at most 5 commands and states the Node version", () => {
  const readme = read("README.md");
  const m = readme.match(/## Local setup[\s\S]*?```sh\n([\s\S]*?)```/);
  expect(m).not.toBeNull();
  const commands = (m?.[1] ?? "")
    .split("\n")
    .flatMap((l) => l.split("&&"))
    .map((c) => c.trim())
    .filter(Boolean);
  expect(commands.length).toBeLessThanOrEqual(5);
  expect(readme).toContain("Node 22.12");
});

it("primer names the production deploy commands", () => {
  const text = read("docs/cloudflare-primer.md");
  for (const c of ["wrangler versions upload", "wrangler versions deploy", "wrangler rollback"]) {
    expect(text).toContain(c);
  }
});

it("production config has no workers.dev and no preview URLs", () => {
  const cfg = read("wrangler.jsonc");
  const prod = cfg.slice(cfg.indexOf('"production": {'));
  expect(prod).toMatch(/"workers_dev":\s*false/);
  expect(prod).toMatch(/"preview_urls":\s*false/);
});

it("every checkout in the workflows drops credentials", () => {
  for (const f of ["ci.yml", "deploy.yml"]) {
    const text = read(`.github/workflows/${f}`);
    const checkouts = text.split("actions/checkout@").length - 1;
    expect(text.split("persist-credentials: false").length - 1, f).toBe(checkouts);
  }
});

it("production rollback runs always and the job has a timeout", () => {
  const text = read(".github/workflows/deploy.yml");
  expect(text).toContain(
    "always() && steps.split.outcome != 'skipped' && steps.promote.outcome != 'success'",
  );
  expect(text).toContain("timeout-minutes:");
  expect(text).toContain('versions deploy "$OLD@100%"');
  expect(text).not.toContain("continue-on-error");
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
