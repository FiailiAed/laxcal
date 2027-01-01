// Copyright 1822 LACROSSE LLC
// WP5 routes: session types, locations and hours (AC-5.1, AC-5.2, AC-5.3). Every request is a plain
// GET or form POST, as a browser without JavaScript sends it.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { PAID_REASON } from "../../../src/domain/session-setup.ts";
import { createApp } from "../../../src/index.ts";
import { sha256Hex } from "../../../src/platform/crypto.ts";
import { csrfFor } from "../../../src/platform/session.ts";
import { DAY, FIXTURE_NOW, fid, seed } from "../../fixtures/db/core.ts";
import { rawSql } from "../../fixtures/db/raw.ts";

const app = createApp({
  fetch: () => {
    throw new Error("no outbound calls");
  },
  now: () => FIXTURE_NOW,
});

type Actor = { userId: string; orgId: string; token: string; csrf: string };
let n = 0;

/** A signed-in trainer with their own organization (unless `orgId` joins another, or is null). */
async function actor(opts: { orgId?: string | null; charges?: 0 | 1 } = {}): Promise<Actor> {
  const key = `wp5-${n++}`;
  const userId = fid(`${key}:user`);
  const orgId = opts.orgId === undefined ? fid(`${key}:org`) : (opts.orgId ?? "");
  const token = `${key}-`.padEnd(43, "x");
  await seed(rawSql, {
    name: key,
    rows: {
      organizations:
        opts.orgId === undefined
          ? [
              {
                id: orgId,
                slug: key,
                name: key,
                tz: "America/New_York",
                stripe_charges_enabled: opts.charges ?? 0,
                created_at: 1,
              },
            ]
          : [],
      users: [{ id: userId, google_sub: key, email: `${key}@example.com`, created_at: 1 }],
      memberships: orgId ? [{ org_id: orgId, user_id: userId, role: "owner", created_at: 1 }] : [],
      auth_sessions: [
        {
          token_hash: await sha256Hex(token),
          user_id: userId,
          expires_at: FIXTURE_NOW + DAY,
          created_at: 1,
        },
      ],
    },
  });
  return { userId, orgId, token, csrf: await csrfFor(token) };
}

const cookie = (a: Actor) => `__Host-laxcal_session=${a.token}`;

function get(a: Actor | null, path: string) {
  return app.request(path, { headers: a ? { cookie: cookie(a) } : {} }, env);
}

/** A form post. `csrf: null` leaves the token out. */
function post(
  a: Actor | null,
  path: string,
  fields: Record<string, string> = {},
  csrf: string | null = a?.csrf ?? null,
) {
  return app.request(
    path,
    {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...(a ? { cookie: cookie(a) } : {}),
      },
      body: new URLSearchParams(csrf === null ? fields : { _csrf: csrf, ...fields }),
    },
    env,
  );
}

async function expect303(res: Response | Promise<Response>, to: string | RegExp) {
  const r = await res;
  expect(r.status).toBe(303);
  if (typeof to === "string") expect(r.headers.get("location")).toBe(to);
  else expect(r.headers.get("location")).toMatch(to);
}

async function body(res: Response | Promise<Response>, status: number): Promise<string> {
  const r = await res;
  expect(r.status).toBe(status);
  return r.text();
}

const one = <T>(sql: string, ...args: string[]) =>
  rawSql
    .prepare(sql)
    .bind(...args)
    .first<T>();

const SESSION = {
  name: "Private lesson",
  slug: "private",
  minutes: "60",
  price: "0",
  capacity: "1",
  location_id: "",
  buffer_before_min: "0",
  buffer_after_min: "5",
  min_notice_hours: "12",
  max_days_ahead: "60",
};
const LOCATION = { name: "North field", address: "1 Example Road" };
const RULE = { weekday: "1", start: "16:00", end: "20:00", tz: "", valid_from: "", valid_to: "" };
const OVERRIDE = { date: "2030-01-09", start: "09:00", end: "12:00", kind: "closed" };

const idOf = async (table: string, column: string, value: string) =>
  (await one<{ id: string }>(`SELECT id FROM ${table} WHERE ${column} = ?`, value))?.id ?? "";

async function newType(a: Actor, over: Partial<typeof SESSION> = {}): Promise<string> {
  const res = await post(a, "/app/sessions", { ...SESSION, ...over });
  expect(res.status).toBe(303);
  return (
    (
      await one<{ id: string }>(
        "SELECT id FROM session_types WHERE org_id = ? AND slug = ?",
        a.orgId,
        over.slug ?? SESSION.slug,
      )
    )?.id ?? ""
  );
}

async function newLocation(a: Actor, name = LOCATION.name): Promise<string> {
  await expect303(post(a, "/app/locations", { ...LOCATION, name }), "/app/sessions");
  return (
    (
      await one<{ id: string }>(
        "SELECT id FROM locations WHERE org_id = ? AND name = ?",
        a.orgId,
        name,
      )
    )?.id ?? ""
  );
}

const typeRow = (id: string) =>
  one<{ name: string; active: number; price_cents: number; trainer_id: string }>(
    "SELECT name, active, price_cents, trainer_id FROM session_types WHERE id = ?",
    id,
  );

type Ids = { type: string; location: string; rule: string; override: string };

/** One of each row, made through the routes. */
async function oneOfEach(a: Actor): Promise<Ids> {
  const location = await newLocation(a);
  const type = await newType(a, { location_id: location });
  await expect303(post(a, "/app/hours/rules", RULE), "/app/hours");
  await expect303(post(a, "/app/hours/overrides", OVERRIDE), "/app/hours");
  return {
    type,
    location,
    rule: await idOf("availability_rules", "trainer_id", a.userId),
    override: await idOf("availability_overrides", "trainer_id", a.userId),
  };
}

let owner: Actor;
let ids: Ids;
beforeAll(async () => {
  owner = await actor();
  ids = await oneOfEach(owner);
});

const GETS: [string, (i: Ids) => string][] = [
  ["GET /app/sessions", () => "/app/sessions"],
  ["GET /app/sessions/:id", (i) => `/app/sessions/${i.type}`],
  ["GET /app/locations/:id", (i) => `/app/locations/${i.location}`],
  ["GET /app/hours", () => "/app/hours"],
  ["GET /app/hours/rules/:id", (i) => `/app/hours/rules/${i.rule}`],
  ["GET /app/hours/overrides/:id", (i) => `/app/hours/overrides/${i.override}`],
];

const POSTS: [string, (i: Ids) => string, Record<string, string>][] = [
  ["POST /app/sessions", () => "/app/sessions", SESSION],
  ["POST /app/sessions/:id", (i) => `/app/sessions/${i.type}`, SESSION],
  ["POST /app/sessions/:id/active", (i) => `/app/sessions/${i.type}/active`, { active: "0" }],
  ["POST /app/locations", () => "/app/locations", LOCATION],
  ["POST /app/locations/:id", (i) => `/app/locations/${i.location}`, LOCATION],
  ["POST /app/locations/:id/delete", (i) => `/app/locations/${i.location}/delete`, {}],
  ["POST /app/hours/rules", () => "/app/hours/rules", RULE],
  ["POST /app/hours/rules/:id", (i) => `/app/hours/rules/${i.rule}`, RULE],
  ["POST /app/hours/rules/:id/end", (i) => `/app/hours/rules/${i.rule}/end`, {}],
  ["POST /app/hours/overrides", () => "/app/hours/overrides", OVERRIDE],
  ["POST /app/hours/overrides/:id", (i) => `/app/hours/overrides/${i.override}`, OVERRIDE],
  ["POST /app/hours/overrides/:id/delete", (i) => `/app/hours/overrides/${i.override}/delete`, {}],
];

/** Everything WP5 can write, to prove a refused request changed nothing. */
async function snapshot(): Promise<string> {
  const out = [];
  for (const t of ["session_types", "locations", "availability_rules", "availability_overrides"]) {
    out.push((await rawSql.prepare(`SELECT * FROM ${t} ORDER BY id`).all()).results);
  }
  return JSON.stringify(out);
}

describe("every WP5 route is guarded", () => {
  it.each(GETS)("%s without a session is 303 to /login", async (_n, path) => {
    await expect303(get(null, path(ids)), "/login");
  });

  it.each(POSTS)("%s without a session is 303 to /login", async (_n, path, fields) => {
    const before = await snapshot();
    await expect303(post(null, path(ids), fields), "/login");
    expect(await snapshot()).toBe(before);
  });

  it.each(POSTS)("%s without or with a wrong CSRF token is 403", async (_n, path, fields) => {
    const before = await snapshot();
    expect((await post(owner, path(ids), fields, null)).status).toBe(403);
    expect((await post(owner, path(ids), fields, "A".repeat(43))).status).toBe(403);
    expect(await snapshot()).toBe(before);
  });

  it.each(GETS)("%s renders for the owner, uncached", async (_n, path) => {
    const res = await get(owner, path(ids));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
  });

  it("without a membership, pages and posts go to /app/start", async () => {
    const lone = await actor({ orgId: null });
    await expect303(get(lone, "/app/sessions"), "/app/start");
    await expect303(get(lone, "/app/hours"), "/app/start");
    for (const [, path, fields] of POSTS) {
      await expect303(post(lone, path(ids), fields), "/app/start");
    }
  });

  it("/app links to the two pages", async () => {
    const home = await body(get(owner, "/app"), 200);
    expect(home).toContain('href="/app/sessions"');
    expect(home).toContain('href="/app/hours"');
  });
});

/** Routes that name a row. */
const BY_ID = POSTS.filter(([name]) => name.includes(":id"));

describe("a row that is not the trainer's is a 404", () => {
  it.each(["another organization", "a colleague", "no row at all"])("%s", async (who) => {
    const stranger = await actor();
    const colleague = await actor({ orgId: owner.orgId });
    const a = who === "a colleague" ? colleague : stranger;
    const target =
      who === "no row at all"
        ? { type: "nope", location: "nope", rule: "nope", override: "nope" }
        : ids;
    // Locations belong to the organization, so a colleague may edit them.
    const skip = (name: string) => who === "a colleague" && name.includes("locations");
    const before = await snapshot();
    for (const [name, path] of GETS.filter(([g]) => g.includes(":id"))) {
      if (skip(name)) continue;
      expect((await get(a, path(target))).status, name).toBe(404);
    }
    for (const [name, path, fields] of BY_ID) {
      if (skip(name)) continue;
      // Both a valid and an invalid form: neither may show or change the row.
      expect((await post(a, path(target), fields)).status, name).toBe(404);
      const invalid = { ...fields, name: "", start: "" };
      if (Object.keys(fields).length > 1) {
        expect((await post(a, path(target), invalid)).status, `${name} invalid`).toBe(404);
      }
    }
    expect(await snapshot()).toBe(before);
    // Nor do their own lists show it.
    const lists = `${await body(get(stranger, "/app/sessions"), 200)}${await body(get(stranger, "/app/hours"), 200)}`;
    for (const id of Object.values(ids)) expect(lists).not.toContain(id);
  });
});

describe("AC-5.1: session types", () => {
  it("creates, edits, deactivates and reactivates", async () => {
    const a = await actor();
    await expect303(post(a, "/app/sessions", SESSION), "/app/sessions");
    const id = await idOf("session_types", "org_id", a.orgId);
    expect(await typeRow(id)).toMatchObject({ active: 1, trainer_id: a.userId });
    const edit = await body(get(a, `/app/sessions/${id}`), 200);
    expect(edit).toContain('value="Private lesson"');
    expect(edit).toContain('value="0.00"');

    await expect303(
      post(a, `/app/sessions/${id}`, { ...SESSION, name: "Renamed" }),
      "/app/sessions",
    );
    expect((await typeRow(id))?.name).toBe("Renamed");

    await expect303(post(a, `/app/sessions/${id}/active`, { active: "0" }), "/app/sessions");
    expect((await typeRow(id))?.active).toBe(0);
    expect(await body(get(a, "/app/sessions"), 200)).toContain("Inactive");
    await expect303(post(a, `/app/sessions/${id}/active`, { active: "1" }), "/app/sessions");
    expect((await typeRow(id))?.active).toBe(1);
  });

  it("re-renders with 400, the errors and the values; nothing is saved", async () => {
    const before = await snapshot();
    const bad = { ...SESSION, minutes: "20", capacity: "101", price: "2000", slug: "new-one" };
    for (const path of ["/app/sessions", `/app/sessions/${ids.type}`]) {
      const page = await body(post(owner, path, bad), 400);
      expect(page).toContain("Enter a multiple of 15 from 15 to 480.");
      expect(page).toContain("Enter a whole number from 1 to 100.");
      expect(page).toContain("Enter a price in dollars from 0 to 1000");
      expect(page).toContain('value="20"');
      expect(page).toContain('aria-invalid="true"');
    }
    expect(await snapshot()).toBe(before);
  });

  it("a taken link name is refused on create and on edit; another organization may use it", async () => {
    const a = await actor();
    await newType(a);
    const taken = "That link name is taken. Choose another.";
    expect(await body(post(a, "/app/sessions", SESSION), 400)).toContain(taken);
    const second = await newType(a, { slug: "second" });
    expect(await body(post(a, `/app/sessions/${second}`, SESSION), 400)).toContain(taken);
    await newType(await actor());
  });

  it("a location of another organization cannot be chosen", async () => {
    const a = await actor();
    const form = { ...SESSION, location_id: ids.location };
    const message = "Choose a location from the list.";
    expect(await body(post(a, "/app/sessions", form), 400)).toContain(message);
    const id = await newType(a);
    expect(await body(post(a, `/app/sessions/${id}`, form), 400)).toContain(message);
    expect(await one("SELECT location_id FROM session_types WHERE id = ?", id)).toEqual({
      location_id: null,
    });
  });

  it("pages the list at 20", async () => {
    const a = await actor();
    for (let i = 0; i < 21; i++) await newType(a, { slug: `s-${i}`, name: `Type ${10 + i}` });
    const first = await body(get(a, "/app/sessions"), 200);
    expect(first).toContain("Type 29<");
    expect(first).not.toContain("Type 30<");
    expect(first).toContain('href="/app/sessions?page=2&amp;lpage=1" rel="next"');
    expect(await body(get(a, "/app/sessions?page=2"), 200)).toContain("Type 30<");
  });
});

describe("AC-5.2: paid session types need Stripe charges", () => {
  const paid = { ...SESSION, price: "25.00" };

  it("creating one saves it inactive and its page says why", async () => {
    const a = await actor();
    const res = await post(a, "/app/sessions", paid);
    const id = await idOf("session_types", "org_id", a.orgId);
    await expect303(res, `/app/sessions/${id}`);
    expect(await typeRow(id)).toMatchObject({ active: 0, price_cents: 2500 });
    expect(await body(get(a, `/app/sessions/${id}`), 200)).toContain(PAID_REASON);
  });

  it("activating one is refused with 400 and the reason", async () => {
    const a = await actor();
    await post(a, "/app/sessions", paid);
    const id = await idOf("session_types", "org_id", a.orgId);
    const page = await body(post(a, `/app/sessions/${id}/active`, { active: "1" }), 400);
    expect(page).toContain(PAID_REASON);
    expect((await typeRow(id))?.active).toBe(0);
  });

  it("pricing an active free type deactivates it; price 0 lets it be activated again", async () => {
    const a = await actor();
    const id = await newType(a);
    await expect303(post(a, `/app/sessions/${id}`, paid), `/app/sessions/${id}`);
    expect(await typeRow(id)).toMatchObject({ active: 0, price_cents: 2500 });
    await expect303(post(a, `/app/sessions/${id}`, SESSION), "/app/sessions");
    await expect303(post(a, `/app/sessions/${id}/active`, { active: "1" }), "/app/sessions");
    expect((await typeRow(id))?.active).toBe(1);
  });

  it("with charges on, a paid type is active and stays so when edited", async () => {
    const a = await actor({ charges: 1 });
    const id = await newType(a, { price: "25" });
    expect((await typeRow(id))?.active).toBe(1);
    await expect303(post(a, `/app/sessions/${id}`, paid), "/app/sessions");
    await expect303(post(a, `/app/sessions/${id}/active`, { active: "0" }), "/app/sessions");
    await expect303(post(a, `/app/sessions/${id}/active`, { active: "1" }), "/app/sessions");
    expect(await typeRow(id)).toMatchObject({ active: 1, price_cents: 2500 });
    expect(await body(get(a, `/app/sessions/${id}`), 200)).not.toContain(PAID_REASON);
  });
});

describe("AC-5.1: locations", () => {
  it("creates, edits and deletes", async () => {
    const a = await actor();
    const id = await newLocation(a);
    await expect303(
      post(a, `/app/locations/${id}`, { name: "South field", address: "" }),
      "/app/sessions",
    );
    expect(await one("SELECT name, address FROM locations WHERE id = ?", id)).toEqual({
      name: "South field",
      address: null,
    });
    await expect303(post(a, `/app/locations/${id}/delete`), "/app/sessions");
    expect(await one("SELECT id FROM locations WHERE id = ?", id)).toBeNull();
    expect((await get(a, `/app/locations/${id}`)).status).toBe(404);
  });

  it("validates with 400", async () => {
    const empty = { name: "", address: "a".repeat(201) };
    for (const path of ["/app/locations", `/app/locations/${ids.location}`]) {
      const page = await body(post(owner, path, empty), 400);
      expect(page).toContain("Enter a name.");
      expect(page).toContain("Use at most 200 characters.");
    }
  });

  it("one in use is not deleted; the page names the session types", async () => {
    const a = await actor();
    const location_id = await newLocation(a);
    await newType(a, { location_id, name: "Uses the field" });
    const page = await body(post(a, `/app/locations/${location_id}/delete`), 400);
    expect(page).toContain("Not deleted. These session types use it: Uses the field.");
    expect(await one("SELECT id FROM locations WHERE id = ?", location_id)).not.toBeNull();
  });

  it("stops at 50 per organization", async () => {
    const a = await actor();
    await seed(rawSql, {
      name: "locations",
      rows: {
        locations: Array.from({ length: 50 }, (_, i) => ({
          id: fid(`${a.orgId}:l:${i}`),
          org_id: a.orgId,
          name: `L${i}`,
          created_at: 1,
        })),
      },
    });
    const page = await body(post(a, "/app/locations", LOCATION), 400);
    expect(page).toContain("You can have up to 50 locations.");
    expect(await one("SELECT COUNT(*) AS n FROM locations WHERE org_id = ?", a.orgId)).toEqual({
      n: 50,
    });
  });
});

const ruleRow = (id: string) =>
  one("SELECT weekday, tz, valid_from, valid_to FROM availability_rules WHERE id = ?", id);

describe("AC-5.1: weekly hours", () => {
  it("creates in the organization's zone, edits, and shows zone labels by weekday (P4)", async () => {
    const a = await actor();
    await expect303(post(a, "/app/hours/rules", RULE), "/app/hours");
    const id = await idOf("availability_rules", "trainer_id", a.userId);
    expect(await ruleRow(id)).toMatchObject({ weekday: 1, tz: "America/New_York" });
    const list = await body(get(a, "/app/hours"), 200);
    expect(list).toContain("<h3>Monday</h3>");
    expect(list).toContain("16:00 to 20:00 ET");

    await expect303(
      post(a, `/app/hours/rules/${id}`, { ...RULE, weekday: "6", tz: "America/Chicago" }),
      "/app/hours",
    );
    expect(await ruleRow(id)).toMatchObject({ weekday: 6, tz: "America/Chicago" });
    expect(await body(get(a, "/app/hours"), 200)).toContain("16:00 to 20:00 CT");
  });

  it("ending keeps the row, dated yesterday, and takes it off the list", async () => {
    const a = await actor();
    await post(a, "/app/hours/rules", RULE);
    const id = await idOf("availability_rules", "trainer_id", a.userId);
    await expect303(post(a, `/app/hours/rules/${id}/end`), "/app/hours");
    // FIXTURE_NOW is 2030-01-06 19:00 in New York, so yesterday there is the 5th.
    expect(await ruleRow(id)).toMatchObject({ valid_from: null, valid_to: "2030-01-05" });
    expect(await body(get(a, "/app/hours"), 200)).not.toContain(id);
    // Ending again does not move the date.
    await post(a, `/app/hours/rules/${id}/end`);
    expect(await ruleRow(id)).toMatchObject({ valid_to: "2030-01-05" });
  });

  // Yesterday in New York is 2030-01-05.
  it.each(["2030-01-06", "2030-06-01"])(
    "ending a rule that starts %s, so never started, deletes it",
    async (valid_from) => {
      const a = await actor();
      await post(a, "/app/hours/rules", { ...RULE, valid_from });
      const id = await idOf("availability_rules", "trainer_id", a.userId);
      await expect303(post(a, `/app/hours/rules/${id}/end`), "/app/hours");
      expect(await ruleRow(id)).toBeNull();
    },
  );

  it("ending a rule that has started keeps it, dated yesterday", async () => {
    const a = await actor();
    await post(a, "/app/hours/rules", { ...RULE, valid_from: "2030-01-05" });
    const id = await idOf("availability_rules", "trainer_id", a.userId);
    await expect303(post(a, `/app/hours/rules/${id}/end`), "/app/hours");
    expect(await ruleRow(id)).toMatchObject({ valid_from: "2030-01-05", valid_to: "2030-01-05" });
  });

  it("stops at 50 running rules; ending one makes room, and an ended one cannot return", async () => {
    const a = await actor();
    await seed(rawSql, {
      name: "rules",
      rows: {
        availability_rules: Array.from({ length: 50 }, (_, i) => ({
          id: fid(`${a.userId}:r:${i}`),
          trainer_id: a.userId,
          weekday: i % 7,
          start_local: "08:00",
          end_local: "09:00",
          tz: "America/New_York",
          created_at: 1,
        })),
      },
    });
    const count = () =>
      one("SELECT COUNT(*) AS n FROM availability_rules WHERE trainer_id = ?", a.userId);
    const message = "You can have up to 50 weekly hours. End one first.";
    expect(await body(post(a, "/app/hours/rules", RULE), 400)).toContain(message);
    expect(await count()).toEqual({ n: 50 });
    // Editing a running rule still works at the cap.
    const ended = fid(`${a.userId}:r:0`);
    await expect303(post(a, `/app/hours/rules/${ended}`, RULE), "/app/hours");

    await expect303(post(a, `/app/hours/rules/${ended}/end`), "/app/hours");
    await expect303(post(a, "/app/hours/rules", RULE), "/app/hours");
    expect(await count()).toEqual({ n: 51 });
    // All 50 running rules are on the three pages; the ended one is not.
    let pages = "";
    for (const p of [1, 2, 3]) pages += await body(get(a, `/app/hours?page=${p}`), 200);
    expect(pages.match(/href="\/app\/hours\/rules\//g)).toHaveLength(50);
    expect(pages).not.toContain(ended);
    expect(await body(post(a, `/app/hours/rules/${ended}`, RULE), 400)).toContain(message);
    expect(await ruleRow(ended)).toMatchObject({ valid_to: "2030-01-05" });
  });

  it("validates with 400 and echoes the values", async () => {
    const before = await snapshot();
    const bad = { ...RULE, start: "20:00", end: "16:00", tz: "Mars/Olympus" };
    for (const path of ["/app/hours/rules", `/app/hours/rules/${ids.rule}`]) {
      const page = await body(post(owner, path, bad), 400);
      expect(page).toContain("End must be after start.");
      expect(page).toContain('value="Mars/Olympus"');
    }
    expect(await snapshot()).toBe(before);
  });

  it("pages the rules at 20", async () => {
    const a = await actor();
    for (let i = 0; i < 21; i++) {
      await post(a, "/app/hours/rules", {
        ...RULE,
        start: `${String(i).padStart(2, "0")}:00`,
        end: `${String(i).padStart(2, "0")}:30`,
      });
    }
    const first = await body(get(a, "/app/hours"), 200);
    expect(first).toContain("19:00 to 19:30");
    expect(first).not.toContain("20:00 to 20:30");
    expect(await body(get(a, "/app/hours?page=2"), 200)).toContain("20:00 to 20:30");
  });
});

describe("AC-5.1: date changes", () => {
  const row = (id: string) =>
    one("SELECT local_date, kind FROM availability_overrides WHERE id = ?", id);

  it("creates, edits and deletes, listing only today and later with the zone (P4)", async () => {
    const a = await actor();
    await expect303(post(a, "/app/hours/overrides", OVERRIDE), "/app/hours");
    const id = await idOf("availability_overrides", "trainer_id", a.userId);
    const list = await body(get(a, "/app/hours"), 200);
    expect(list).toContain("2030-01-09, 09:00 to 12:00 EST");
    await expect303(
      post(a, `/app/hours/overrides/${id}`, { ...OVERRIDE, date: "2030-07-01", kind: "open" }),
      "/app/hours",
    );
    expect(await row(id)).toEqual({ local_date: "2030-07-01", kind: "open" });
    expect(await body(get(a, `/app/hours/overrides/${id}`), 200)).toContain("Times are in EDT.");

    await post(a, `/app/hours/overrides/${id}`, { ...OVERRIDE, date: "2030-01-05" });
    expect(await body(get(a, "/app/hours"), 200)).not.toContain(id);

    await expect303(post(a, `/app/hours/overrides/${id}/delete`), "/app/hours");
    expect(await row(id)).toBeNull();
  });

  it("validates with 400", async () => {
    const bad = { ...OVERRIDE, date: "2030-02-30", end: "08:00" };
    for (const path of ["/app/hours/overrides", `/app/hours/overrides/${ids.override}`]) {
      const page = await body(post(owner, path, bad), 400);
      expect(page).toContain("Enter a date as YYYY-MM-DD.");
      expect(page).toContain("End must be after start.");
    }
  });
});
