// Copyright 1822 LACROSSE LLC
// The signed-in pages cannot be fetched by axe (check 7): they need a session, and the Worker has
// no test-only sign-in. Their worst-case HTML is kept in tests/fixtures/pages/, and
// tests/e2e/a11y.spec.ts loads it with page.setContent. This test fails when a fixture no longer
// matches the current render. Refresh with: UPDATE_PAGE_FIXTURES=1 npx vitest run signed-in-pages
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

vi.mock("../../../src/styles/base.css", () => ({
  default: readFileSync("src/styles/base.css", "utf8"),
}));

const NONCE = "fixture-nonce-000000000=";
const CSRF = "A".repeat(43);

async function renders(): Promise<Record<string, string>> {
  const { appStartPage } = await import("../../../src/views/pages/app-start.tsx");
  const { appHomePage } = await import("../../../src/views/pages/app-home.tsx");
  return {
    "app-start.html": appStartPage(NONCE, CSRF),
    "app-start-errors.html": appStartPage(
      NONCE,
      CSRF,
      { name: "N".repeat(80), slug: "a--b", tz: "Mars/Olympus", consent: true },
      {
        form: "That link name is taken. Choose another.",
        name: "Use at most 80 characters.",
        slug: "Use lower-case letters, digits and single hyphens, starting and ending with a letter or digit.",
        tz: "Enter a time zone such as America/New_York.",
      },
    ),
    "app-home.html": appHomePage(NONCE, CSRF, "N".repeat(80)),
  };
}

it("tests/fixtures/pages/ matches the current render of the signed-in pages", async () => {
  for (const [file, html] of Object.entries(await renders())) {
    const path = `tests/fixtures/pages/${file}`;
    if (process.env.UPDATE_PAGE_FIXTURES === "1") writeFileSync(path, html);
    expect(readFileSync(path, "utf8"), `${path} is stale`).toBe(html);
  }
});
