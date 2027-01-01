// Copyright 1822 LACROSSE LLC
// WP7 public booking flow through the real Worker app and the local D1, as a browser without
// JavaScript uses it: plain GETs and form POSTs.
// AC-7.1 pages, AC-7.2 a free booking reaches confirmed, AC-7.5 SEC3 and SEC5, and PLAN 8.2 step 2.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import type { Effect } from "../../../src/domain/booking-states.ts";
import { WP7_HANDLERS } from "../../../src/domain/effects.ts";
import { createApp } from "../../../src/index.ts";
import type { AppDeps } from "../../../src/platform/context.ts";
import { sha256Hex } from "../../../src/platform/crypto.ts";
import { issueFormToken } from "../../../src/platform/form-token.ts";
import type { CalendarProvider } from "../../../src/providers/calendar/index.ts";
import { bookingOrg, TUESDAY_9AM } from "../../fixtures/db/booking.ts";
import { DAY, FIXTURE_NOW, fid, seed } from "../../fixtures/db/core.ts";
import { rawSql } from "../../fixtures/db/raw.ts";

/** Sunday 2030-01-06 19:00 in New York. */
const NOW = FIXTURE_NOW;
let clock = NOW;

function appWith(extra: Partial<AppDeps> = {}) {
  return createApp({
    fetch: () => {
      throw new Error("no outbound calls");
    },
    now: () => clock,
    sleep: async () => {},
    ...extra,
  });
}
const app = appWith();

const ORG = bookingOrg("wp7r", [
  { slug: "lesson", minutes: 60 },
  { slug: "clinic", minutes: 60, capacity: 50 },
  { slug: "paid", minutes: 60, priceCents: 2500 },
  { slug: "off", minutes: 60, active: 0 },
]);
const MANY = bookingOrg(
  "wp7many",
  Array.from({ length: 45 }, (_, i) => ({ slug: `t${String(i).padStart(2, "0")}`, minutes: 30 })),
);

beforeAll(async () => {
  await seed(rawSql, ORG.fixture);
  await seed(rawSql, MANY.fixture);
});

let ipCounter = 0;
/** A fresh client address per booker unless one is given. */
const nextIp = () => `198.51.100.${++ipCounter % 250}`;

function get(path: string, e: object = env) {
  return app.request(path, {}, e);
}

/** A form token signed as the book page signs it, for a POST whose page shows no form. */
function signed(type: string, startAt: number): Promise<string> {
  const key = (env as unknown as { FORM_TOKEN_KEY: string }).FORM_TOKEN_KEY;
  return issueFormToken(
    key,
    { orgId: ORG.orgId, sessionTypeId: ORG.typeIds[type] ?? "", startAt },
    clock,
  );
}

async function formToken(path: string): Promise<string> {
  const html = await (await get(path)).text();
  const m = /name="_token" value="([^"]+)"/.exec(html);
  if (!m?.[1]) throw new Error(`no form token on ${path}`);
  return m[1];
}

type Booker = { name?: string; email?: string; phone?: string; athlete?: string; website?: string };

async function post(
  type: string,
  startAt: number,
  opts: {
    booker?: Booker;
    token?: string | null;
    ip?: string;
    headers?: Record<string, string>;
    a?: ReturnType<typeof appWith>;
    e?: object;
  } = {},
) {
  const path = `/${ORG.slug}/${type}/book`;
  const token = opts.token === undefined ? await formToken(`${path}?start=${startAt}`) : opts.token;
  const b = {
    name: "Pat Parent",
    email: `pat-${++ipCounter}@example.com`,
    phone: "",
    athlete: "Sam",
    website: "",
    ...opts.booker,
  };
  const body = new URLSearchParams({ start: String(startAt), ...b });
  if (token !== null) body.set("_token", token);
  return (opts.a ?? app).request(
    path,
    {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "CF-Connecting-IP": opts.ip ?? nextIp(),
        ...opts.headers,
      },
      body,
    },
    opts.e ?? env,
  );
}

const count = async (sql: string, ...binds: (string | number)[]) =>
  (
    (await rawSql
      .prepare(sql)
      .bind(...binds)
      .first<{ n: number }>()) ?? { n: 0 }
  ).n;

describe("AC-7.1: GET /{org}", () => {
  it("lists active session types with minutes, price and location", async () => {
    const res = await get(`/${ORG.slug}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(
      `<a href="/${ORG.slug}/lesson">Session lesson</a>: 60 min, Free, Field wp7r`,
    );
    expect(html).toContain("Session paid</a>: 60 min, $25.00, Field wp7r");
    expect(html).not.toContain("Session off");
    // P1
    expect(html).toContain("<title>Org wp7r | Book a session</title>");
    expect(html).toContain('<meta property="og:title" content="Org wp7r | Book a session"/>');
    expect(html).toContain(
      '<meta name="description" content="Book a training session with Org wp7r."/>',
    );
    expect(html).toContain('<meta property="og:description"');
    expect(res.headers.get("Server-Timing")).toMatch(
      /route;dur=.*db;dur=.*avail;dur=.*render;dur=/,
    );
  });

  it("pages at 20 types (C9)", async () => {
    const one = await (await get(`/${MANY.slug}`)).text();
    const types = (h: string) => h.match(new RegExp(`<li><a href="/${MANY.slug}/`, "g"));
    expect(types(one)).toHaveLength(20);
    expect(one).toContain(`href="/${MANY.slug}?page=2" rel="next"`);
    expect(one).not.toContain('rel="prev"');
    const three = await (await get(`/${MANY.slug}?page=3`)).text();
    expect(types(three)).toHaveLength(5);
    expect(three).toContain(`href="/${MANY.slug}?page=2" rel="prev"`);
    expect(three).not.toContain('rel="next"');
    // A bad page number is page 1.
    const bad = await (await get(`/${MANY.slug}?page=x`)).text();
    expect(bad.replace(/nonce="[^"]+"/g, "")).toBe(one.replace(/nonce="[^"]+"/g, ""));
  });

  it("an unknown organization, a reserved slug (P6) or a malformed one is 404", async () => {
    for (const p of ["/no-such-org", "/b", "/auth", "/webhooks", "/static", "/admin", "/A_B"]) {
      expect((await get(p)).status, p).toBe(404);
    }
    // Fixed routes still answer first.
    expect((await get("/healthz")).status).toBe(200);
    expect((await get("/privacy")).status).toBe(200);
    expect((await get("/login")).status).toBe(200);
  });
});

describe("AC-7.1: GET /{org}/{session}", () => {
  it("lists 14 days as days with time links, each time with its zone (P3, P4)", async () => {
    const res = await get(`/${ORG.slug}/lesson`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Times are in the America/New_York time zone.");
    expect(html).toContain("<h2>Tuesday, January 8</h2>");
    expect(html).toContain(
      `<a class="time" href="/${ORG.slug}/lesson/book?start=${TUESDAY_9AM}">9:00 AM EST</a>`,
    );
    // Today (Sunday 19:00) is past 17:00, so 13 days are listed: Monday 7 to Saturday 19, each
    // with the 29 quarter-hour starts of a 60 minute session from 09:00 to 16:00.
    expect(html.match(/class="time"/g)).toHaveLength(13 * 29);
    expect(html).toContain("January 6 to January 19");
    expect(html).not.toContain('rel="prev"');
    expect(html).toContain(`href="/${ORG.slug}/lesson?from=2030-01-20" rel="next"`);
    expect(res.headers.get("Server-Timing")).toMatch(/avail;dur=\d/);
  });

  it("?from= moves by 14 days; a past or bad date is today", async () => {
    const html = await (await get(`/${ORG.slug}/lesson?from=2030-01-20`)).text();
    expect(html).toContain("January 20 to February 2");
    expect(html).toContain(`href="/${ORG.slug}/lesson?from=2030-01-06" rel="prev"`);
    const today = await (await get(`/${ORG.slug}/lesson`)).text();
    for (const bad of ["2020-01-01", "x", "2030-02-30"]) {
      const h = await (await get(`/${ORG.slug}/lesson?from=${bad}`)).text();
      expect(h.replace(/nonce="[^"]+"/g, "")).toBe(today.replace(/nonce="[^"]+"/g, ""));
    }
    // Past the 60 day horizon: clamped to its last day, with no next link.
    const far = await (await get(`/${ORG.slug}/lesson?from=2031-01-01`)).text();
    expect(far).toContain("March 7 to March 20");
    expect(far).toContain("<h2>Thursday, March 7</h2>");
    expect(far).not.toContain("<h2>Friday, March 8</h2>");
    expect(far).not.toContain('rel="next"');
  });

  it("a session type with several places says how many are left", async () => {
    const html = await (await get(`/${ORG.slug}/clinic`)).text();
    expect(html).toContain("9:00 AM EST, 50 left</a>");
  });

  it("an inactive or unknown session type is 404", async () => {
    expect((await get(`/${ORG.slug}/off`)).status).toBe(404);
    expect((await get(`/${ORG.slug}/nope`)).status).toBe(404);
    expect((await get(`/${ORG.slug}/Bad_Slug`)).status).toBe(404);
    expect((await get(`/no-such-org/lesson`)).status).toBe(404);
  });
});

describe("AC-7.1: GET /{org}/{session}/book", () => {
  it("shows the time with its zone, the price, the policy placeholder and the form", async () => {
    const res = await get(`/${ORG.slug}/lesson/book?start=${TUESDAY_9AM}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const html = await res.text();
    expect(html).toContain("Tuesday, January 8, 2030, 9:00 AM EST");
    expect(html).toContain("<strong>Price:</strong> Free");
    expect(html).toContain("[[LEGAL: cancel policy]]");
    expect(html).toContain("[[LEGAL: booking consent]]");
    expect(html).toContain("Cancel cutoff: 24 hours before the start.");
    for (const name of ["name", "email", "phone", "athlete", "website", "_token", "start"])
      expect(html).toContain(`name="${name}"`);
  });

  it("a start that is not offered shows the time list again with a notice", async () => {
    const at3am = TUESDAY_9AM - 6 * 3600;
    const res = await get(`/${ORG.slug}/lesson/book?start=${at3am}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("That time is no longer available. Choose another time.");
    expect(html).toContain('class="time"');
    expect(html).not.toContain('name="_token"');
  });

  it("a malformed start is 404", async () => {
    for (const s of ["", "abc", "12", "-1", "1e9", "99999999999999"])
      expect((await get(`/${ORG.slug}/lesson/book?start=${s}`)).status, s).toBe(404);
  });
});

describe("AC-7.2: a free booking reaches confirmed and shows /b/{token}", () => {
  let token = "";
  let bookingId = "";

  it("POST answers 303 to /b/{token}", async () => {
    const res = await post("lesson", TUESDAY_9AM, {
      booker: { email: " Casey@Example.com ", phone: "+1 555 0100" },
      ip: "203.0.113.50",
    });
    expect(res.status).toBe(303);
    const location = res.headers.get("Location") ?? "";
    expect(location).toMatch(/^\/b\/[A-Za-z0-9_-]{22}$/);
    token = location.slice(3);
    // The token is not in any other header (Server-Timing included).
    for (const [k, v] of res.headers) if (k !== "location") expect(v).not.toContain(token);
  });

  it("the booking is confirmed, with only the SHA-256 of the token stored (SEC3)", async () => {
    const row = await rawSql
      .prepare("SELECT * FROM bookings WHERE manage_token_hash = ?")
      .bind(await sha256Hex(token))
      .first<Record<string, unknown>>();
    expect(row).toMatchObject({
      status: "confirmed",
      booker_email: "casey@example.com",
      booker_phone: "+1 555 0100",
      athlete_first_name: "Sam",
      price_cents_snapshot: 0,
      currency: "usd",
      hold_expires_at: NOW + 600,
      confirmed_at: NOW,
    });
    expect(JSON.parse(String(row?.policy_snapshot_json))).toEqual({
      cancelCutoffHours: 24,
      refundRule: "full_before_cutoff",
    });
    bookingId = String(row?.id);
    // 128 random bits: 22 base64url characters, and the raw token appears in no column.
    expect(Buffer.from(token, "base64url")).toHaveLength(16);
    expect(JSON.stringify(row)).not.toContain(token);
    // 60 minutes, no buffers: 4 claimed cells. The effects of 8.3 row 2 are recorded once.
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM slot_claims WHERE occurrence_id = ?",
        String(row?.occurrence_id),
      ),
    ).toBe(4);
    const effects = await rawSql
      .prepare("SELECT effect, status FROM booking_effects WHERE booking_id = ? ORDER BY effect")
      .bind(bookingId)
      .all();
    expect(effects.results).toEqual([
      { effect: "send_email:booking_confirmed", status: "done" },
      { effect: "send_email:trainer_new_booking", status: "done" },
      { effect: "write_calendar_event", status: "done" },
    ]);
  });

  it("GET /b/{token} shows status, time, session and location, privately", async () => {
    const res = await get(`/b/${token}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Referrer-Policy")).toBe("same-origin");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(res.headers.get("Server-Timing") ?? "").not.toContain(token);
    const html = await res.text();
    expect(html).toContain("<strong>Status:</strong> Confirmed");
    expect(html).toContain("Tuesday, January 8, 2030, 9:00 AM EST");
    expect(html).toContain("Session lesson, 60 min");
    expect(html).toContain("Field wp7r, 1 Example Road");
    // No dead links: .ics, cancel, reschedule and message arrive with WP8, WP12 and WP13.
    expect(html).not.toMatch(/href="\/b\//);
  });

  it("AC-7.5: a guessed, altered or reused-elsewhere token is 404", async () => {
    const guesses = [
      "AAAAAAAAAAAAAAAAAAAAAA",
      `${token.slice(0, 21)}${token[21] === "A" ? "B" : "A"}`,
      `${token}A`,
      token.slice(0, 21),
      await sha256Hex(token), // the stored hash is not a token
      token.toLowerCase() === token ? token.toUpperCase() : token.toLowerCase(),
      "Zml4dHVyZS1ib29raW5nMQ", // the budget fixture's token: not in this database
    ];
    for (const g of guesses) expect((await get(`/b/${g}`)).status, g).toBe(404);
    expect((await get(`/b/${encodeURIComponent("../../etc")}`)).status).toBe(404);
  });

  it("the same start cannot be booked twice: the time list comes back with a notice", async () => {
    // The book page no longer offers a form for it, so sign one as the earlier page did.
    const key = (env as unknown as { FORM_TOKEN_KEY: string }).FORM_TOKEN_KEY;
    const binding = {
      orgId: ORG.orgId,
      sessionTypeId: ORG.typeIds.lesson ?? "",
      startAt: TUESDAY_9AM,
    };
    const res = await post("lesson", TUESDAY_9AM, {
      token: await issueFormToken(key, binding, NOW),
    });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("That time is no longer available");
    // The clinic shares the trainer: its 9:00 overlaps the lesson and is no longer offered either.
    const clinic = await (await get(`/${ORG.slug}/clinic?from=2030-01-08`)).text();
    expect(clinic).not.toContain(`start=${TUESDAY_9AM}"`);
  });
});

describe("AC-7.5 and P5: the form is refused without a valid form token", () => {
  const at = TUESDAY_9AM + 2 * DAY;

  it("missing, forged, or issued for another start", async () => {
    const before = await count("SELECT COUNT(*) AS n FROM bookings");
    const other = await formToken(`/${ORG.slug}/lesson/book?start=${at + 3600}`);
    for (const token of [
      null,
      "",
      "1894000000.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      other,
    ]) {
      const res = await post("lesson", at, { token });
      expect(res.status).toBe(403);
      expect(await res.text()).toContain("This form is out of date.");
    }
    expect(await count("SELECT COUNT(*) AS n FROM bookings")).toBe(before);
  });

  it("an expired token (over an hour old)", async () => {
    const token = await formToken(`/${ORG.slug}/lesson/book?start=${at}`);
    clock = NOW + 3601;
    try {
      expect((await post("lesson", at, { token })).status).toBe(403);
    } finally {
      clock = NOW;
    }
  });

  it("a post marked cross-site by the browser", async () => {
    const res = await post("lesson", at, { headers: { Origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    const res2 = await post("lesson", at, { headers: { "Sec-Fetch-Site": "cross-site" } });
    expect(res2.status).toBe(403);
    // Same origin is fine.
    const ok = await post("lesson", at, { headers: { Origin: "http://localhost" } });
    expect(ok.status).toBe(303);
  });

  it("without the Worker secrets, booking is closed (fail closed)", async () => {
    const noKeys = { ...env, RATE_LIMIT_KEY: undefined, FORM_TOKEN_KEY: undefined };
    const page = await get(`/${ORG.slug}/lesson/book?start=${at + 7200}`, noKeys);
    expect(page.status).toBe(503);
    expect(await page.text()).toContain("Online booking is not available right now.");
    const token = await formToken(`/${ORG.slug}/lesson/book?start=${at + 7200}`);
    const res = await post("lesson", at + 7200, { token, e: noKeys });
    expect(res.status).toBe(503);
  });
});

describe("validation, honeypot and paid sessions write nothing", () => {
  const at = TUESDAY_9AM + 3 * DAY;

  it("errors are shown in plain words with the values kept", async () => {
    const res = await post("lesson", at, {
      booker: { name: "", email: "nope", athlete: "Sam<script>" },
    });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain("Enter your name.");
    expect(html).toContain("Enter an email address such as name@example.com.");
    expect(html).toContain('value="nope"');
    expect(html).toContain("Sam&lt;script&gt;");
    expect(html).toContain('name="_token"');
  });

  it("a filled honeypot is refused", async () => {
    const before = await count("SELECT COUNT(*) AS n FROM bookings");
    const res = await post("lesson", at, { booker: { website: "http://spam.example" } });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("Your booking was not sent.");
    expect(await count("SELECT COUNT(*) AS n FROM bookings")).toBe(before);
  });

  it("a paid session type shows the notice instead of the form (review S6)", async () => {
    const res = await get(`/${ORG.slug}/paid/book?start=${at}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("This session needs online payment");
    expect(html).not.toContain('name="_token"');
  });

  it("a paid session type is refused before any hold (free only until WP11)", async () => {
    const res = await post("paid", at, { token: await signed("paid", at) });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("This session needs online payment");
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM occurrences WHERE session_type_id = ?",
        ORG.typeIds.paid ?? "",
      ),
    ).toBe(0);
  });
});

describe("AC-7.5 SEC5: rate limits", () => {
  it("10 holds per network per hour; the 11th is refused; other networks are not", async () => {
    const base = TUESDAY_9AM + 5 * DAY;
    const ip = "2001:db8:aa:bb::1";
    for (let i = 0; i < 10; i++) {
      // Each from a different address in the same /64.
      const res = await post("clinic", base, { ip: `2001:db8:aa:bb::${i + 1}` });
      expect(res.status, `hold ${i + 1}`).toBe(303);
    }
    const eleventh = await post("clinic", base, { ip });
    expect(eleventh.status).toBe(429);
    expect(await eleventh.text()).toContain("Too many bookings were made from your network");
    expect((await post("clinic", base, { ip: "2001:db8:aa:cc::1" })).status).toBe(303);
    // An hour later the window has moved on.
    clock = NOW + 3601;
    try {
      expect((await post("clinic", base, { ip })).status).toBe(303);
    } finally {
      clock = NOW;
    }
  });

  it("the rate log holds only HMACs of networks, and only the current hour", async () => {
    await rawSql
      .prepare("INSERT INTO hold_rate_log (booking_id, ip_hash, created_at) VALUES (?, ?, ?)")
      .bind("stale-row", "0".repeat(64), NOW - 3600)
      .run();
    expect((await post("clinic", TUESDAY_9AM + 6 * DAY, { ip: "192.0.2.77" })).status).toBe(303);
    expect(
      await count("SELECT COUNT(*) AS n FROM hold_rate_log WHERE booking_id = 'stale-row'"),
    ).toBe(0);
    const { results } = await rawSql
      .prepare("SELECT ip_hash FROM hold_rate_log")
      .all<{ ip_hash: string }>();
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(r.ip_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(r.ip_hash).not.toContain("192");
    }
  });

  it("2 live holds per email: a third is refused while they last", async () => {
    const email = "twice@example.com";
    const occ = fid("wp7r:held-occ");
    const start = TUESDAY_9AM + 8 * DAY;
    await seed(rawSql, {
      name: "two holds",
      rows: {
        occurrences: [
          {
            id: occ,
            session_type_id: ORG.typeIds.clinic ?? "",
            trainer_id: ORG.trainerId,
            start_at: start,
            end_at: start + 3600,
            capacity: 50,
            created_at: NOW,
          },
        ],
        bookings: [1, 2].map((i) => ({
          id: fid(`wp7r:held:${i}`),
          occurrence_id: occ,
          org_id: ORG.orgId,
          status: "held",
          booker_name: "Held",
          booker_email: email,
          manage_token_hash: fid(`wp7r:held:${i}`).padEnd(64, "0"),
          hold_expires_at: NOW + 300,
          price_cents_snapshot: 0,
          currency: "usd",
          policy_snapshot_json: "{}",
          created_at: NOW,
        })),
      },
    });
    const res = await post("clinic", start + 3600, { booker: { email: "Twice@Example.com" } });
    expect(res.status).toBe(429);
    expect(await res.text()).toContain("already has 2 bookings waiting");
    // When the holds expire (DM5, no job), the email may book again.
    clock = NOW + 301;
    try {
      expect((await post("clinic", start + 3600, { booker: { email } })).status).toBe(303);
    } finally {
      clock = NOW;
    }
  });
});

describe("WP7 security review M1: free slots cannot all be taken by one person", () => {
  it("attack 1: one /48 across many /64s is capped at 30 holds an hour (the 31st is refused)", async () => {
    const start = TUESDAY_9AM + 13 * DAY;
    for (let i = 0; i < 30; i++) {
      const res = await post("clinic", start, { ip: `2001:db8:77:${i.toString(16)}::1` });
      expect(res.status, `hold ${i + 1}`).toBe(303);
    }
    const res = await post("clinic", start, { ip: "2001:db8:77:ff::1" });
    expect(res.status).toBe(429);
    expect(await res.text()).toContain("from your internet provider&#39;s network");
    // Another /48 is not affected.
    expect((await post("clinic", start, { ip: "2001:db8:78::1" })).status).toBe(303);
  });

  it("attack 2: one email across many networks is capped at 4 upcoming bookings per organization", async () => {
    const email = "grabber@example.com";
    const base = TUESDAY_9AM + 14 * DAY;
    for (let i = 0; i < 4; i++) {
      const res = await post("lesson", base + i * 3600, { booker: { email } });
      expect(res.status, `booking ${i + 1}`).toBe(303);
    }
    const fifth = await post("lesson", base + 4 * 3600, {
      booker: { email: "Grabber@Example.com" },
    });
    expect(fifth.status).toBe(429);
    expect(await fifth.text()).toContain("already has 4 upcoming bookings with this organization");
    // L6: scoped by organization: the same email can book with another one.
    const other = `/${MANY.slug}/t00/book`;
    const at = base + 5 * 3600;
    const token = /name="_token" value="([^"]+)"/.exec(
      await (await get(`${other}?start=${at}`)).text(),
    )?.[1];
    const res = await app.request(
      other,
      {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "CF-Connecting-IP": nextIp(),
        },
        body: new URLSearchParams({
          start: String(at),
          _token: token ?? "",
          name: "Grabber",
          email,
          phone: "",
          athlete: "Sam",
          website: "",
        }),
      },
      env,
    );
    expect(res.status).toBe(303);
  });

  it("past sessions do not count towards the 4", async () => {
    // The 4 bookings above start on day 14; once they are over, the same email may book again.
    const email = "grabber@example.com";
    const later = TUESDAY_9AM + 15 * DAY;
    clock = NOW + 16 * DAY; // every session of attack 2 has started
    try {
      const token = await signed("lesson", later + 3600);
      const res = await post("lesson", later + 3600, { booker: { email }, token });
      expect(res.status).toBe(303);
    } finally {
      clock = NOW;
    }
  });
});

describe("WP7 security review L5: the public placeholder key is refused outside localhost", () => {
  const at = TUESDAY_9AM + 16 * DAY;

  it("a deployed Worker with the placeholder keys closes booking", async () => {
    const res = await app.request(`https://laxcal.co/${ORG.slug}/lesson/book?start=${at}`, {}, env);
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("Online booking is not available right now.");
  });

  it("a real-length key works on any host; a short one does not", async () => {
    const real = { ...env, RATE_LIMIT_KEY: "r".repeat(43), FORM_TOKEN_KEY: "f".repeat(43) };
    const ok = await app.request(`https://laxcal.co/${ORG.slug}/lesson/book?start=${at}`, {}, real);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain('name="_token"');
    const short = { ...env, RATE_LIMIT_KEY: "r".repeat(31), FORM_TOKEN_KEY: "f".repeat(43) };
    const no = await app.request(`/${ORG.slug}/lesson/book?start=${at}`, {}, short);
    expect(no.status).toBe(503);
  });
});

describe("PLAN 8.2 step 2: the trainer's calendar", () => {
  const CAL = bookingOrg("wp7cal", [{ slug: "lesson", minutes: 60 }]);
  const at = TUESDAY_9AM + DAY;
  let lastSync = NOW;

  beforeAll(async () => {
    await seed(rawSql, CAL.fixture);
    await seed(rawSql, {
      name: "calendar",
      rows: {
        calendar_connections: [
          {
            id: fid("wp7cal:conn"),
            user_id: CAL.trainerId,
            refresh_token_enc: "test", // gitleaks:allow (not a ciphertext)
            key_version: 1,
            status: "ok",
            last_sync_at: NOW,
            created_at: NOW,
          },
        ],
      },
    });
  });

  const never = () => new Promise<void>(() => {});

  async function book(calendar: CalendarProvider, sleep: () => Promise<void> = never) {
    await rawSql
      .prepare("UPDATE calendar_connections SET last_sync_at = ? WHERE id = ?")
      .bind(lastSync, fid("wp7cal:conn"))
      .run();
    const a = appWith({ calendar, sleep });
    const path = `/${CAL.slug}/lesson/book`;
    const html = await (await a.request(`${path}?start=${at}`, {}, env)).text();
    const token = /name="_token" value="([^"]+)"/.exec(html)?.[1] ?? "";
    return a.request(
      path,
      {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "CF-Connecting-IP": nextIp(),
        },
        body: new URLSearchParams({
          start: String(at),
          _token: token,
          name: "Pat",
          email: `cal-${++ipCounter}@example.com`,
          phone: "",
          athlete: "Sam",
          website: "",
        }),
      },
      env,
    );
  }

  it("busy time in the claim interval re-renders the time list", async () => {
    const res = await book({ freeBusy: async () => [{ startAt: at + 1800, endAt: at + 2400 }] });
    expect(res.status).toBe(409);
    expect(await res.text()).toContain("Someone booked that time just before you.");
  });

  it("a calendar error with a stale sync refuses with a retry message", async () => {
    lastSync = NOW - 20 * 60;
    const res = await book({ freeBusy: () => Promise.reject(new Error("down")) });
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("We could not check the trainer&#39;s calendar.");
  });

  it("a calendar timeout with a sync under 20 minutes old proceeds", async () => {
    lastSync = NOW - 20 * 60 + 1;
    const res = await book({ freeBusy: () => new Promise(() => {}) }, async () => {});
    expect(res.status).toBe(303);
  });
});

describe("review S1: after a lost race the time list is read again", () => {
  const RACE = bookingOrg("wp7lost", [{ slug: "lesson", minutes: 60 }]);
  const at = TUESDAY_9AM + 2 * DAY;

  beforeAll(async () => {
    await seed(rawSql, RACE.fixture);
    // A calendar connection makes the claim call the (fake) calendar after reading the times.
    await seed(rawSql, {
      name: "lost race calendar",
      rows: {
        calendar_connections: [
          {
            id: fid("wp7lost:conn"),
            user_id: RACE.trainerId,
            refresh_token_enc: "test", // gitleaks:allow (not a ciphertext)
            key_version: 1,
            status: "ok",
            last_sync_at: NOW,
            created_at: NOW,
          },
        ],
      },
    });
  });

  it("the start the winner took is no longer listed", async () => {
    const occ = fid("wp7lost:winner-occ");
    // Between this request's read of the times and its claim, another booker wins the start.
    const winnerBooks: CalendarProvider = {
      freeBusy: async () => {
        await seed(rawSql, {
          name: "winner",
          rows: {
            occurrences: [
              {
                id: occ,
                session_type_id: RACE.typeIds.lesson ?? "",
                trainer_id: RACE.trainerId,
                start_at: at,
                end_at: at + 3600,
                capacity: 1,
                created_at: NOW,
              },
            ],
            slot_claims: [0, 1, 2, 3].map((k) => ({
              trainer_id: RACE.trainerId,
              cell_start: at + k * 900,
              occurrence_id: occ,
              created_at: NOW,
            })),
            bookings: [
              {
                id: fid("wp7lost:winner"),
                occurrence_id: occ,
                org_id: RACE.orgId,
                status: "confirmed",
                booker_name: "Winner",
                booker_email: "winner@example.com",
                manage_token_hash: fid("wp7lost:winner").padEnd(64, "0"),
                price_cents_snapshot: 0,
                currency: "usd",
                policy_snapshot_json: "{}",
                created_at: NOW,
                confirmed_at: NOW,
              },
            ],
          },
        });
        return [];
      },
    };
    const a = appWith({ calendar: winnerBooks });
    const path = `/${RACE.slug}/lesson/book`;
    const page = await (await a.request(`${path}?start=${at}`, {}, env)).text();
    const token = /name="_token" value="([^"]+)"/.exec(page)?.[1] ?? "";
    const res = await a.request(
      path,
      {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "CF-Connecting-IP": nextIp(),
        },
        body: new URLSearchParams({
          start: String(at),
          _token: token,
          name: "Loser",
          email: "loser@example.com",
          phone: "",
          athlete: "Sam",
          website: "",
        }),
      },
      env,
    );
    expect(res.status).toBe(409);
    const html = await res.text();
    expect(html).toContain("Someone booked that time just before you.");
    expect(html).toContain('class="time"'); // the rest of the list is there
    expect(html).not.toContain(`start=${at}"`);
  });
});

describe("8.3 effects run through injected handlers", () => {
  it("a failing handler does not undo the confirmed booking; its effect stays unrun", async () => {
    const failing = {
      ...WP7_HANDLERS,
      write_calendar_event: async (_id: string, _e: Effect) => {
        throw new Error("calendar down");
      },
    };
    const res = await post("lesson", TUESDAY_9AM + 9 * DAY, { a: appWith({ effects: failing }) });
    expect(res.status).toBe(303);
    const token = (res.headers.get("Location") ?? "").slice(3);
    const row = await rawSql
      .prepare("SELECT id, status FROM bookings WHERE manage_token_hash = ?")
      .bind(await sha256Hex(token))
      .first<{ id: string; status: string }>();
    expect(row?.status).toBe("confirmed");
    // The effects stay owed, in the ledger, for the retry path (review S3).
    const owed = await rawSql
      .prepare("SELECT effect, status FROM booking_effects WHERE booking_id = ? ORDER BY seq")
      .bind(row?.id ?? "")
      .all();
    expect(owed.results).toEqual([
      { effect: "write_calendar_event", status: "pending" },
      { effect: "send_email:booking_confirmed", status: "pending" },
      { effect: "send_email:trainer_new_booking", status: "pending" },
    ]);
  });

  it("review S2: a failing effect ledger does not lose the booker's link", async () => {
    const logged: string[] = [];
    const original = console.error;
    console.error = (...a: unknown[]) => {
      logged.push(a.map(String).join(" "));
    };
    try {
      const broken = () => ({
        owed: () => Promise.reject(new Error("D1_ERROR: storage unavailable, secret@example.com")),
        claim: async () => null,
        done: async () => {},
        release: async () => {},
      });
      const res = await post("lesson", TUESDAY_9AM + 10 * DAY, {
        a: appWith({ ledger: broken }),
        booker: { email: "linkkeeper@example.com" },
      });
      expect(res.status).toBe(303);
      const token = (res.headers.get("Location") ?? "").slice(3);
      expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/);
      const page = await get(`/b/${token}`);
      expect(await page.text()).toContain("<strong>Status:</strong> Confirmed");
      // One fixed line: no token, email or error text (SEC10).
      expect(logged).toEqual(["error: booking effects deferred"]);
    } finally {
      console.error = original;
    }
  });
});

describe("review nit (c): /b/{token} shows a lapsed hold as expired (DM5)", () => {
  it("without any job having run", async () => {
    const token = "ExpiredHoldToken000001";
    const occ = fid("wp7r:lapsed-occ");
    const start = TUESDAY_9AM + 11 * DAY;
    await seed(rawSql, {
      name: "lapsed hold",
      rows: {
        occurrences: [
          {
            id: occ,
            session_type_id: ORG.typeIds.lesson ?? "",
            trainer_id: ORG.trainerId,
            start_at: start,
            end_at: start + 3600,
            capacity: 1,
            created_at: NOW,
          },
        ],
        bookings: [
          {
            id: fid("wp7r:lapsed"),
            occurrence_id: occ,
            org_id: ORG.orgId,
            status: "held",
            booker_name: "Held",
            booker_email: "lapsed@example.com",
            manage_token_hash: await sha256Hex(token),
            hold_expires_at: NOW + 60,
            price_cents_snapshot: 0,
            currency: "usd",
            policy_snapshot_json: "{}",
            created_at: NOW,
          },
        ],
      },
    });
    expect(await (await get(`/b/${token}`)).text()).toContain("Held, not confirmed yet");
    clock = NOW + 60;
    try {
      expect(await (await get(`/b/${token}`)).text()).toContain(
        "Expired: this time was not confirmed",
      );
    } finally {
      clock = NOW;
    }
  });
});

describe("C3 (review S8, WP7 perf): each booker page render makes exactly one D1 round trip", () => {
  /** The real D1 binding, counting round trips: each first/all/run/raw, and each batch as one. */
  function counting() {
    const real = (env as unknown as { DB: D1Database }).DB;
    let trips = 0;
    const wrap = (stmt: D1PreparedStatement): D1PreparedStatement =>
      new Proxy(stmt, {
        get(target, prop, receiver) {
          if (prop === "__real") return target;
          const v = Reflect.get(target, prop, receiver);
          if (typeof v !== "function") return v;
          if (prop === "bind") return (...args: unknown[]) => wrap(v.apply(target, args));
          if (["first", "all", "run", "raw"].includes(String(prop)))
            return (...args: unknown[]) => {
              trips++;
              return v.apply(target, args);
            };
          return v.bind(target);
        },
      });
    const db = new Proxy(real, {
      get(target, prop, receiver) {
        const v = Reflect.get(target, prop, receiver);
        if (prop === "prepare") return (q: string) => wrap(target.prepare(q));
        if (prop === "batch")
          return (stmts: D1PreparedStatement[]) => {
            trips++;
            // Unwrap: batch needs the real statements.
            return target.batch(
              stmts.map((s) => (s as unknown as { __real?: D1PreparedStatement }).__real ?? s),
            );
          };
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    return { env: { ...env, DB: db }, trips: () => trips };
  }

  it.each([
    ["org", `/${ORG.slug}`],
    ["session", `/${ORG.slug}/clinic`],
    ["book", `/${ORG.slug}/clinic/book?start=${TUESDAY_9AM + 12 * DAY}`],
    ["booking", "/b/ExpiredHoldToken000001"],
  ])("%s", async (_name, path) => {
    const c = counting();
    const res = await app.request(path, {}, c.env);
    expect(res.status).toBe(200);
    expect(c.trips()).toBe(1);
  });

  it("a page far from its guessed dates takes one more trip, never more", async () => {
    // ?from= past the 60 day horizon is clamped to the horizon after the first query.
    const c = counting();
    const res = await app.request(`/${ORG.slug}/lesson?from=2031-01-01`, {}, c.env);
    expect(res.status).toBe(200);
    expect(c.trips()).toBe(2);
  });

  it("a reserved or malformed slug costs no round trip", async () => {
    for (const path of [
      "/b",
      "/A_B",
      `/${ORG.slug}/Bad_Slug`,
      `/${ORG.slug}/Bad_Slug/book?start=1894021200`,
    ]) {
      const c = counting();
      expect((await app.request(path, {}, c.env)).status, path).toBe(404);
      expect(c.trips(), path).toBe(0);
    }
  });
});
