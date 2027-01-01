// Copyright 1822 LACROSSE LLC
// WP5 (AC-5.1): a signed-in trainer creates a location, a session type and weekly hours. It runs
// with JavaScript off and on (playwright.config.ts); with it on, axe checks each live page.
//
// Google sign-in cannot finish against a test server (see auth.spec.ts) and the Worker has no
// test-only sign-in, so the spec writes its own trainer and session into the LOCAL D1. It therefore
// runs only against a local `wrangler dev` and is skipped against a deployed preview.
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "http://localhost:8787";
const LOCAL = new URL(BASE).hostname === "localhost";

/** A new trainer with an organization and a session; returns the session token. */
function seedTrainer(): string {
  const token = randomBytes(32).toString("base64url");
  const key = `e2e-${randomBytes(6).toString("hex")}`;
  const hash = createHash("sha256").update(token).digest("hex");
  const now = Math.floor(Date.now() / 1000);
  const sql = [
    `INSERT INTO organizations (id, slug, name, tz, created_at)
      VALUES ('${key}', '${key}', 'E2E Club', 'America/New_York', ${now})`,
    `INSERT INTO users (id, google_sub, email, created_at)
      VALUES ('${key}', '${key}', '${key}@example.com', ${now})`,
    `INSERT INTO memberships (org_id, user_id, role, created_at)
      VALUES ('${key}', '${key}', 'owner', ${now})`,
    `INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at)
      VALUES ('${hash}', '${key}', ${now + 3600}, ${now})`,
  ].join(";");
  execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--local", "--command", sql], {
    stdio: "pipe",
  });
  return token;
}

async function axe(page: Page, javaScriptEnabled: boolean | undefined) {
  if (!javaScriptEnabled) return; // axe needs JavaScript to inject itself
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter((v) => v.impact === "serious" || v.impact === "critical")).toEqual([]);
}

test("a trainer creates a location, a session type and weekly hours", async ({
  page,
  context,
  javaScriptEnabled,
}) => {
  test.skip(!LOCAL, "needs the local D1 to sign in; not run against a deployed preview");
  test.setTimeout(90_000); // seeding starts wrangler, which takes several seconds
  await context.addCookies([
    {
      name: "__Host-laxcal_session",
      value: seedTrainer(),
      domain: "localhost",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);

  await page.goto("/app");
  await page.getByRole("link", { name: "Session types" }).last().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Session types");

  await page.getByLabel("Location name").fill("North field");
  await page.getByLabel("Address (optional)").fill("1 Example Road");
  await page.getByRole("button", { name: "Add location" }).click();
  await expect(page.getByRole("link", { name: "North field" })).toBeVisible();

  const type = page.locator('form[action="/app/sessions"]');
  await type.getByLabel("Name", { exact: true }).fill("Private lesson");
  await type.getByLabel("Link name").fill("private");
  await type.getByLabel("Location", { exact: true }).selectOption({ label: "North field" });
  await type.getByRole("button", { name: "Add session type" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Private lesson" })).toContainText(
    "60 min, Free, places: 1, North field, Active",
  );
  await axe(page, javaScriptEnabled);

  await page.getByRole("link", { name: "Private lesson" }).click();
  await axe(page, javaScriptEnabled);
  await page.getByRole("button", { name: "Deactivate" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Private lesson" })).toContainText(
    "Inactive",
  );

  await page.getByRole("link", { name: "North field" }).click();
  await axe(page, javaScriptEnabled);

  await page.getByRole("link", { name: "Hours" }).click();
  const rule = page.locator('form[action="/app/hours/rules"]');
  await rule.getByLabel("Day", { exact: true }).selectOption({ label: "Tuesday" });
  await rule.getByLabel("Start").fill("16:00");
  await rule.getByLabel("End").fill("20:00");
  await rule.getByRole("button", { name: "Add hours" }).click();
  await expect(page.getByRole("heading", { level: 3, name: "Tuesday" })).toBeVisible();
  await expect(page.getByRole("link", { name: "16:00 to 20:00 ET" })).toBeVisible();
  await axe(page, javaScriptEnabled);

  await page.getByRole("link", { name: "16:00 to 20:00 ET" }).click();
  await axe(page, javaScriptEnabled);
  await page.getByRole("button", { name: "End these hours" }).click();
  await expect(page.getByRole("link", { name: "16:00 to 20:00 ET" })).toHaveCount(0);
});
