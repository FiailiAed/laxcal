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
  const { appSessionsPage } = await import("../../../src/views/pages/app-sessions.tsx");
  const { appSessionEditPage } = await import("../../../src/views/pages/app-session-edit.tsx");
  const { appLocationEditPage } = await import("../../../src/views/pages/app-location-edit.tsx");
  const { appHoursPage } = await import("../../../src/views/pages/app-hours.tsx");
  const { appRuleEditPage } = await import("../../../src/views/pages/app-rule-edit.tsx");
  const { appOverrideEditPage } = await import("../../../src/views/pages/app-override-edit.tsx");
  const { PAID_REASON } = await import("../../../src/domain/session-setup.ts");
  // One row of each list, both pagers, and a rejected form with errors.
  const locations = [{ id: "loc1", name: "North field" }];
  const pageTwo = { page: 2, hasNext: true, href: (p: number) => `/app/x?page=${p}` };
  const bad = (values: Record<string, string>) => ({
    values,
    errors: Object.fromEntries(Object.keys(values).map((k) => [k, "Check this."])),
  });
  const session = bad({
    name: "",
    slug: "-",
    minutes: "1",
    price: "x",
    capacity: "0",
    location_id: "",
    buffer_before_min: "1",
    buffer_after_min: "1",
    min_notice_hours: "x",
    max_days_ahead: "0",
  });
  const rule = bad({ weekday: "1", start: "", end: "", tz: "x", valid_from: "", valid_to: "" });
  const override = bad({ date: "", start: "", end: "", kind: "open" });
  return {
    "app-sessions.html": appSessionsPage(NONCE, {
      csrf: CSRF,
      sessionTypes: [
        {
          id: "st1",
          name: "N".repeat(80),
          minutes: 60,
          priceCents: 2500,
          capacity: 1,
          locationName: "North field",
          active: 0,
        },
      ],
      sessionPages: pageTwo,
      locations,
      listedLocations: locations,
      locationPages: pageTwo,
      sessionForm: session,
    }),
    "app-session-edit.html": appSessionEditPage(NONCE, {
      csrf: CSRF,
      id: "st1",
      active: 0,
      blocked: PAID_REASON,
      form: session,
      rejected: true,
      locations,
    }),
    "app-location-edit.html": appLocationEditPage(NONCE, {
      csrf: CSRF,
      id: "loc1",
      form: bad({ name: "", address: "x" }),
      rejected: true,
    }),
    "app-hours.html": appHoursPage(NONCE, {
      csrf: CSRF,
      rules: [
        {
          id: "r1",
          weekday: 1,
          startLocal: "16:00",
          endLocal: "20:00",
          zone: "ET",
          validFrom: "2030-01-01",
          validTo: "2030-12-31",
        },
      ],
      rulePages: pageTwo,
      overrides: [
        {
          id: "o1",
          localDate: "2030-01-08",
          startLocal: "09:00",
          endLocal: "12:00",
          zone: "EST",
          kind: "closed",
        },
      ],
      overridePages: pageTwo,
      tz: "America/New_York",
      ruleForm: rule,
    }),
    "app-rule-edit.html": appRuleEditPage(NONCE, {
      csrf: CSRF,
      id: "r1",
      zone: "ET",
      form: rule,
      rejected: true,
    }),
    "app-override-edit.html": appOverrideEditPage(NONCE, {
      csrf: CSRF,
      id: "o1",
      zone: "EST",
      form: override,
      rejected: true,
    }),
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
