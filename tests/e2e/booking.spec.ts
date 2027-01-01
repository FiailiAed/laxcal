// Copyright 1822 LACROSSE LLC
// AC-7.6: a booker completes a free booking on a 390 px wide phone screen. The spec runs in both
// Playwright projects (playwright.config.ts): with JavaScript off, which is what AC-7.6 requires,
// and with it on, where axe also checks each page.
//
// The organization is written straight into the LOCAL D1 (there is no trainer sign-in in a test
// server), so the spec runs only against a local `wrangler dev` and is skipped against a deployed
// preview, like setup.spec.ts.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "http://localhost:8787";
const LOCAL = new URL(BASE).hostname === "localhost";

test.use({ viewport: { width: 390, height: 844 } });

/** A new organization with one free session type; every day 09:00 to 17:00 New York time. */
function seedOrg(): string {
  const key = `e2e-${randomBytes(6).toString("hex")}`;
  const sql = [
    `INSERT INTO organizations (id, slug, name, tz, created_at)
      VALUES ('${key}', '${key}', 'E2E Lacrosse', 'America/New_York', 0)`,
    `INSERT INTO users (id, google_sub, email, created_at)
      VALUES ('${key}', '${key}', '${key}@example.com', 0)`,
    `INSERT INTO memberships (org_id, user_id, role, created_at) VALUES ('${key}', '${key}', 'owner', 0)`,
    `INSERT INTO session_types (id, org_id, trainer_id, slug, name, minutes, price_cents, capacity,
      min_notice_hours, max_days_ahead, created_at)
      VALUES ('${key}', '${key}', '${key}', 'lesson', 'Private lesson', 60, 0, 1, 0, 60, 0)`,
    ...Array.from(
      { length: 7 },
      (_, w) => `INSERT INTO availability_rules (id, trainer_id, weekday, start_local, end_local,
        tz, created_at) VALUES ('${key}-${w}', '${key}', ${w}, '09:00', '17:00',
        'America/New_York', 0)`,
    ),
  ].join(";");
  execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--command", sql], {
    stdio: "pipe",
  });
  return key;
}

async function axe(page: Page, javaScriptEnabled: boolean | undefined) {
  if (!javaScriptEnabled) return; // axe needs JavaScript to inject itself
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}

test("a booker books a free session on a phone", async ({ page, javaScriptEnabled }) => {
  test.skip(!LOCAL, "needs the local D1 for its organization; not run against a deployed preview");
  test.setTimeout(90_000); // seeding starts wrangler, which takes several seconds
  const slug = seedOrg();

  await page.goto(`/${slug}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("E2E Lacrosse");
  await axe(page, javaScriptEnabled);
  await page.getByRole("link", { name: "Private lesson" }).click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Private lesson");
  await expect(page.getByText("Times are in the America/New_York time zone.")).toBeVisible();
  await axe(page, javaScriptEnabled);
  const first = page.locator("a.time").first();
  const label = (await first.textContent()) ?? "";
  expect(label).toMatch(/^\d{1,2}:\d{2} [AP]M E[SD]T$/);
  await first.click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Book Private lesson");
  await axe(page, javaScriptEnabled);
  await page.getByLabel("Your name").fill("Pat Parent");
  await page.getByLabel("Email").fill("pat@example.com");
  await page.getByLabel("Athlete's first name").fill("Sam");
  await page.getByRole("button", { name: "Book this time" }).click();

  await expect(page).toHaveURL(/\/b\/[A-Za-z0-9_-]{22}$/);
  await expect(page.getByText("Status: Confirmed")).toBeVisible();
  await expect(page.getByText(label.replace(/ E[SD]T$/, ""))).toBeVisible();
  await axe(page, javaScriptEnabled);
  // Nothing on the page is wider than the phone screen.
  for (const part of ["main", "footer"]) {
    const box = await page.locator(part).boundingBox();
    expect(box?.width ?? 0).toBeLessThanOrEqual(390);
  }
});
