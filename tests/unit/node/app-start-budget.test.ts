// Copyright 1822 LACROSSE LLC
// C1 for /app/start: it needs a session, so scripts/budget.ts (which fetches without cookies)
// cannot reach it. This renders its worst case and judges it the same way: Brotli q4 (D24).
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { LIMIT, measure, WARN } from "../../../scripts/lib/budget-core.ts";

// Wrangler inlines the stylesheet as text; give Vitest the same text.
vi.mock("../../../src/styles/base.css", () => ({
  default: readFileSync("src/styles/base.css", "utf8"),
}));

it("a 50 kB post re-renders /app/start within C1 at Brotli q4 (values clipped)", async () => {
  const { appStartPage } = await import("../../../src/views/pages/app-start.tsx");
  const { clipForEcho, ECHO_MAX } = await import("../../../src/domain/org-setup.ts");
  const huge = "x".repeat(50_000);
  const values = { ...clipForEcho({ name: huge, slug: huge, tz: huge }), consent: true };
  expect(values.name).toHaveLength(ECHO_MAX.name);
  expect(values.slug).toHaveLength(ECHO_MAX.slug);
  expect(values.tz).toHaveLength(ECHO_MAX.tz);
  const html = appStartPage("n".repeat(24), "A".repeat(43), values, {
    name: "Use at most 80 characters.",
    slug: "Use 3 to 40 characters.",
    tz: "Enter a time zone.",
  });
  expect(measure(html).q4).toBeLessThanOrEqual(WARN);
});

it("/app/start and /app at their worst case are within C1 at Brotli q4", async () => {
  const { appStartPage } = await import("../../../src/views/pages/app-start.tsx");
  const { appHomePage } = await import("../../../src/views/pages/app-home.tsx");
  const csrf = "A".repeat(43);
  // Every field at its longest, every error shown.
  const start = appStartPage(
    "n".repeat(24),
    csrf,
    {
      name: "N".repeat(80),
      slug: "s".repeat(40),
      tz: "America/Argentina/ComodRivadavia",
      consent: true,
    },
    {
      form: "That link name is taken. Choose another.",
      name: "Use at most 80 characters.",
      slug: "Use lower-case letters, digits and single hyphens, starting and ending with a letter or digit.",
      tz: "Enter a time zone such as America/New_York.",
    },
  );
  const home = appHomePage("n".repeat(24), csrf, "N".repeat(80));
  for (const html of [start, home]) {
    expect(html).toContain("/* Copyright 1822 LACROSSE LLC */"); // the real CSS is inlined
    const m = measure(html);
    expect(m.q4).toBeLessThanOrEqual(LIMIT);
    expect(m.q4).toBeLessThanOrEqual(WARN);
    console.log(`brotli q4 ${m.q4} bytes, raw ${m.raw}`);
  }
});
