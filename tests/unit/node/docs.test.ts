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

it("staging runs on workers.dev with no staging.laxcal.co route until H0.1 (D22)", () => {
  const cfg = read("wrangler.jsonc");
  const staging = cfg.slice(cfg.indexOf('"staging": {'), cfg.indexOf('"production": {'));
  expect(staging).toMatch(/"workers_dev":\s*true/);
  // Only the commented-out restore hint may name the domain; no live route.
  const live = staging
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");
  expect(live).not.toContain("staging.laxcal.co");
  expect(live).not.toMatch(/"routes"/);
});

it("the staging smoke test takes BASE_URL from the deploy, not a fixed name (D22)", () => {
  const job = jobBlock(read(".github/workflows/deploy.yml"), "staging");
  expect(job).not.toContain("BASE_URL: https://");
  expect(job).toContain(`BASE_URL: ${ghExpr("steps.deploy.outputs.url")}`);
  expect(job).toContain("scripts/wrangler-output.ts deploy-url");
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

/** Text of one top-level job in a workflow (no YAML parser is a direct dependency). */
function jobBlock(text: string, job: string): string {
  const lines = text.split("\n");
  const start = lines.indexOf(`  ${job}:`);
  if (start < 0) throw new Error(`job ${job} not found`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^ {0,2}\S/.test(l));
  return rest.slice(0, end < 0 ? rest.length : end).join("\n");
}

it("every production step has its own timeout and the job timeout exceeds their sum", () => {
  const job = jobBlock(read(".github/workflows/deploy.yml"), "production");
  const [head, stepsText] = job.split(/^ {4}steps:$/m);
  expect(stepsText, "production job has a steps: block").toBeDefined();
  const jobTimeout = /^ {4}timeout-minutes: (\d+)\s*$/m.exec(head ?? "");
  expect(jobTimeout, "job-level timeout-minutes").not.toBeNull();
  // Each step starts with "      - " (6 spaces); its keys sit at 8 spaces.
  const steps = (stepsText ?? "").split(/^ {6}- /m).slice(1);
  expect(steps.length).toBeGreaterThanOrEqual(10);
  let sum = 0;
  for (const s of steps) {
    const [first = "", ...more] = s.split("\n");
    // The step's own keys: the first line, and lines at exactly 8 spaces. Deeper lines belong to
    // `run: |`, `with:` or `env:` and must not count.
    const keys = [first, ...more.filter((l) => /^ {8}\S/.test(l)).map((l) => l.slice(8))];
    const m = keys.map((k) => /^timeout-minutes: (\d+)\s*$/.exec(k)).find(Boolean);
    const label = first;
    expect(m, `step without timeout-minutes: ${label}`).toBeDefined();
    const n = Number(m?.[1]);
    expect(n, label).toBeGreaterThan(0);
    sum += n;
  }
  for (const id of ["split", "guard", "promote"]) {
    expect(
      steps.some((s) => s.includes(`id: ${id}\n`)),
      id,
    ).toBe(true);
  }
  expect(steps.some((s) => s.startsWith("name: Automatic rollback"))).toBe(true);
  expect(Number(jobTimeout?.[1])).toBeGreaterThan(sum);
});

/** Number of wrangler mentions on a shell line, outside echoed text, not preceded by `timeout`. */
function uncappedWrangler(line: string): number {
  // Drop only the echoed text: quoted strings or words up to the next ; & | separator. A line with
  // command substitution ($( ) or backticks, even inside double quotes) runs code from inside the
  // echo, so it is not stripped at all (fail closed).
  const substitutes = /\$\(|`/.test(line);
  const code = substitutes
    ? line
    : line.replace(/\becho\s+(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^;&|"'])*/g, "");
  const all = code.match(/\bwrangler\b/g)?.length ?? 0;
  const capped = code.match(/\btimeout\s+(?:-k\s+\d+\s+)?\d+\s+npx wrangler\b/g)?.length ?? 0;
  return all - capped;
}

it("the uncapped-wrangler detector ignores only echoed text", () => {
  expect(uncappedWrangler('echo "::warning::wrangler rollback failed 3 times"')).toBe(0);
  expect(uncappedWrangler("echo wrangler failed")).toBe(0);
  expect(uncappedWrangler("echo retry; npx wrangler rollback x")).toBe(1);
  expect(uncappedWrangler('echo "a; wrangler"; npx wrangler rollback x')).toBe(1);
  expect(uncappedWrangler("echo retry && npx wrangler rollback x")).toBe(1);
  expect(uncappedWrangler("if npx wrangler rollback x; then")).toBe(1);
  expect(uncappedWrangler("echo retry; timeout -k 10 90 npx wrangler rollback x")).toBe(0);
  // Command substitution inside echo runs wrangler.
  expect(uncappedWrangler("echo $(npx wrangler rollback x)")).toBe(1);
  expect(uncappedWrangler('echo "$(npx wrangler rollback x)"')).toBe(1);
  expect(uncappedWrangler("echo `npx wrangler rollback x`")).toBe(1);
  expect(uncappedWrangler("echo $(timeout 90 npx wrangler rollback x)")).toBe(0);
});

/** A GitHub expression, built from parts so the lint rule on template-like strings stays quiet. */
const ghExpr = (x: string) => ["$", "{{ ", x, " }}"].join("");

it("the production job's first step allows only FiailiAed from main (D19)", () => {
  const job = jobBlock(read(".github/workflows/deploy.yml"), "production");
  const [, stepsText = ""] = job.split(/^ {4}steps:$/m);
  const first = stepsText.split(/^ {6}- /m)[1] ?? "";
  expect(first).toMatch(/^name: Gate/);
  expect(first).toContain(`TRIGGERING_ACTOR: ${ghExpr("github.triggering_actor")}`);
  expect(first).toContain('[ "$TRIGGERING_ACTOR" != "FiailiAed" ]');
  expect(first).toContain("::error::Production deploys may only be started by FiailiAed (D19)");
  expect(first).toContain(`REF: ${ghExpr("github.ref")}`);
  expect(first).toContain('[ "$REF" != "refs/heads/main" ]');
  // No expression interpolation inside the script itself (values come in through env:).
  const script = first.split(/^ {8}run: \|$/m)[1] ?? "";
  expect(script.length).toBeGreaterThan(0);
  expect(script).not.toContain("${{");
});

it("CODEOWNERS requires FiailiAed on every R1 and D21 path", () => {
  const owners = read("CODEOWNERS")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
  const owned = new Map(owners.map((l) => [l.split(/\s+/)[0], l.split(/\s+/).slice(1)]));
  for (const p of [
    // R1
    "/src/providers/payments/",
    "/src/routes/system/",
    "/src/platform/crypto*",
    "/src/domain/claim.ts",
    "/src/domain/booking-states.ts",
    "/migrations/",
    "/.github/",
    // D21
    "/scripts/",
    "/package.json",
    "/CODEOWNERS",
    "/wrangler.jsonc",
    "/tsconfig.json",
    "/biome.json",
    "/vitest.config.ts",
    "/playwright.config.ts",
    "/lighthouserc.cjs",
    "/.gitleaks.toml",
  ]) {
    expect(owned.get(p), p).toContain("@FiailiAed");
  }
});

it("every wrangler call in the rollback step is capped with timeout", () => {
  const job = jobBlock(read(".github/workflows/deploy.yml"), "production");
  const step = job.split(/^ {6}- /m).find((s) => s.startsWith("name: Automatic rollback")) ?? "";
  const script = step.split(/^ {8}run: \|$/m)[1] ?? "";
  const calls = script.match(/\bnpx wrangler\b/g)?.length ?? 0;
  expect(calls, "rollback and fallback calls").toBeGreaterThanOrEqual(2);
  for (const l of script.split("\n")) {
    expect(uncappedWrangler(l), `uncapped wrangler call: ${l.trim()}`).toBe(0);
  }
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

it("the preview job deploys to the separate laxcal-preview Worker, never to staging (WP4 review)", () => {
  const job = jobBlock(read(".github/workflows/ci.yml"), "preview");
  expect(job).toContain("npx wrangler d1 migrations apply laxcal-preview --remote --env preview");
  expect(job).toContain('npx wrangler versions upload --env preview --preview-alias "pr-$PR"');
  expect(job.indexOf("npx wrangler d1 migrations apply")).toBeLessThan(
    job.indexOf("npx wrangler versions upload"),
  );
  expect(job).not.toMatch(/--env\s+staging/);
  expect(job).not.toMatch(/--env\s+production/);
  expect(job).toMatch(/^ {4}timeout-minutes: \d+$/m);
  // Secrets reach the step only through env:, never inside the script.
  const script = job.split(/^ {8}run: \|$/m).at(-1) ?? "";
  expect(script).not.toContain("secrets.");
  // R4: forks never reach the preview job.
  expect(job).toContain("github.event.pull_request.head.repo.full_name == github.repository");
});

it("check 4 still compares against the staging schema", () => {
  const job = jobBlock(read(".github/workflows/ci.yml"), "migrations");
  expect(job).toContain("scripts/check-migrations.ts");
  expect(job).not.toMatch(/check-migrations\.ts[^\n]*--local-only/);
});
