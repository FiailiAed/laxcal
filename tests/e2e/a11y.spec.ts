// Copyright 1822 LACROSSE LLC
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

for (const p of pages) {
  test(`axe: ${p.name}`, async ({ page }) => {
    await page.goto(p.path);
    const r = await new AxeBuilder({ page }).analyze();
    expect(blocking(r.violations)).toEqual([]);
  });
}
