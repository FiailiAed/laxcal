// Copyright 1822 LACROSSE LLC
// C1 beyond the ASCII budget fixtures: the WP5 list pages with full pages of rows and text that
// compresses badly (random CJK, 3 bytes a character), plus a rejected form echoing its longest
// values. Judged as scripts/budget.ts judges: Brotli q4 (D24).
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { LIMIT, measure } from "../../../scripts/lib/budget-core.ts";

vi.mock("../../../src/styles/base.css", () => ({
  default: readFileSync("src/styles/base.css", "utf8"),
}));

let seed = 1;
/** Deterministic pseudo-random text, `n` characters of CJK. */
function noise(n: number): string {
  let out = "";
  for (let i = 0; i < n; i++) {
    seed = (seed * 48271) % 2147483647;
    out += String.fromCharCode(0x4e00 + (seed % 20000));
  }
  return out;
}

const NONCE = "n".repeat(24);
const CSRF = "A".repeat(43);
const id = (i: number) => `abcdefghijklmnopqrstuvw${String(i).padStart(3, "0")}`;
const pages = { page: 2, hasNext: true, href: (p: number) => `/app/sessions?page=${p}&lpage=2` };

function judge(name: string, html: string) {
  const m = measure(html);
  console.log(`${name} worst case: brotli q4 ${m.q4} bytes, raw ${m.raw}`);
  expect(m.q4).toBeLessThanOrEqual(LIMIT);
}

it("/app/sessions: 20 session types, 20 listed of 50 locations, both forms' longest echo", async () => {
  const { appSessionsPage } = await import("../../../src/views/pages/app-sessions.tsx");
  const { clipValues } = await import("../../../src/domain/session-setup.ts");
  const locations = Array.from({ length: 50 }, (_, i) => ({ id: id(i), name: noise(80) }));
  const values = clipValues({ name: noise(5000), address: noise(5000), slug: noise(5000) });
  judge(
    "app-sessions",
    appSessionsPage(NONCE, {
      csrf: CSRF,
      sessionTypes: Array.from({ length: 20 }, (_, i) => ({
        id: id(i),
        name: noise(80),
        minutes: 480,
        priceCents: 100_000,
        capacity: 100,
        locationName: noise(80),
        active: 0,
      })),
      sessionPages: pages,
      locations,
      listedLocations: locations.slice(0, 20),
      locationPages: pages,
      sessionForm: { values, errors: { name: "Use at most 80 characters." } },
    }),
  );
});

it("/app/hours: a full page of the capped rules and date changes, with a rejected form", async () => {
  const { appHoursPage } = await import("../../../src/views/pages/app-hours.tsx");
  const { clipValues } = await import("../../../src/domain/session-setup.ts");
  judge(
    "app-hours",
    appHoursPage(NONCE, {
      csrf: CSRF,
      rules: Array.from({ length: 20 }, (_, i) => ({
        id: id(i),
        weekday: i % 7,
        startLocal: "16:00",
        endLocal: "20:00",
        zone: "GMT+12:45",
        validFrom: "2030-01-01",
        validTo: "2030-12-31",
      })),
      rulePages: pages,
      overrides: Array.from({ length: 20 }, (_, i) => ({
        id: id(i),
        localDate: "2030-01-08",
        startLocal: "09:00",
        endLocal: "12:00",
        zone: "GMT+12:45",
        kind: "closed" as const,
      })),
      overridePages: pages,
      tz: "America/Argentina/ComodRivadavia",
      ruleForm: {
        values: clipValues({ weekday: "1", start: noise(5000), end: noise(5000), tz: noise(5000) }),
        errors: {},
        message: "You can have up to 50 weekly hours. End one first.",
      },
    }),
  );
});
