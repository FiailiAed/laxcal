// Copyright 1822 LACROSSE LLC
import { readdirSync, readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { pages } from "../../scripts/pages.ts";

// Check 7: fail on serious or critical. Runs in the js-on project only (see playwright.config.ts).
const blocking = (violations: { impact?: string | null }[]) =>
  violations.filter((v) => v.impact === "serious" || v.impact === "critical");

test("axe self-test: image without alt is found", async ({ page }) => {
  await page.setContent(
    '<!doctype html><html lang="en"><title>t</title><main><img src="x.png"></main></html>',
  );
  const r = await new AxeBuilder({ page }).analyze();
  expect(blocking(r.violations).length).toBeGreaterThan(0);
});

test("axe self-test: clean document has no findings", async ({ page }) => {
  await page.setContent(
    '<!doctype html><html lang="en"><title>t</title><main><h1>Hi</h1></main></html>',
  );
  const r = await new AxeBuilder({ page }).analyze();
  expect(blocking(r.violations)).toEqual([]);
});

// Signed-in pages would redirect to /login here; they are checked from their HTML below.
for (const p of pages.filter((q) => !q.signedIn)) {
  test(`axe: ${p.name}`, async ({ page }) => {
    await page.goto(p.path);
    const r = await new AxeBuilder({ page }).analyze();
    expect(blocking(r.violations)).toEqual([]);
  });
}

// Signed-in pages need a session, so axe checks their rendered HTML instead (no test-only sign-in
// in the Worker). tests/unit/node/signed-in-pages.test.ts keeps these files equal to the render.
const SIGNED_IN = "tests/fixtures/pages";
for (const file of readdirSync(SIGNED_IN).filter((f) => f.endsWith(".html"))) {
  test(`axe: signed-in ${file}`, async ({ page }) => {
    await page.setContent(readFileSync(`${SIGNED_IN}/${file}`, "utf8"));
    const r = await new AxeBuilder({ page }).analyze();
    expect(blocking(r.violations)).toEqual([]);
  });
}
