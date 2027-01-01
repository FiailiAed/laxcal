// Copyright 1822 LACROSSE LLC
// AC-7.7: makes one free booking against the LOCAL D1 and prints each step of the flow with the
// file and line of the code that does it. It calls the same functions the booking route calls
// (src/routes/public/book-flow.ts), so what it prints is what a real booking does.
//
// Run: node --experimental-strip-types scripts/trace-booking.ts
//
// Local only (SEC9): the database is the one `wrangler dev` uses on this machine, reached through
// Wrangler's getPlatformProxy with remote bindings off. It refuses any argument naming a remote
// database or an environment. It prints no token, email or phone (SEC10).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { getBookingByTokenHash } from "../src/db/bookings.ts";
import { checkBooker } from "../src/domain/booking-form.ts";
import { WP7_HANDLERS } from "../src/domain/effects.ts";
import { localDate } from "../src/domain/session-setup.ts";
import { longWhen } from "../src/domain/time.ts";
import { sha256Hex } from "../src/platform/crypto.ts";
import type { Env } from "../src/platform/env.ts";
import { checkFormToken, issueFormToken } from "../src/platform/form-token.ts";
import { networkHashes } from "../src/platform/rate-limit.ts";
import type { Db, Sql } from "../src/platform/sql.ts";
import { noCalendar } from "../src/providers/calendar/index.ts";
import {
  bookFree,
  loadBookable,
  slotsAt,
  type Timing,
  utcDate,
} from "../src/routes/public/book-flow.ts";

const refused = process.argv
  .slice(2)
  .filter((a) => /remote|^--env|^-e$|preview|staging|prod/i.test(a));
if (refused.length > 0) {
  console.error(`Refused: ${refused.join(" ")}. This script only ever uses the local D1 (SEC9).`);
  process.exit(1);
}

/** `file:line` of the function `name` in `file`, read from the source so it never goes stale. */
function where(file: string, name: string): string {
  const lines = readFileSync(file, "utf8").split("\n");
  const i = lines.findIndex((l) => new RegExp(`function ${name}\\b`).test(l));
  if (i < 0) throw new Error(`${name} not found in ${file}`);
  return `${file}:${i + 1}`;
}

let stepNo = 0;
function step(what: string, file: string, name: string, result: string): void {
  stepNo++;
  console.log(`\n${String(stepNo).padStart(2)}. ${what}`);
  console.log(`    code:   ${where(file, name)} (${name})`);
  console.log(`    result: ${result}`);
}

const FLOW = "src/routes/public/book-flow.ts";
const ORG_SLUG = "trace-org";
const TYPE_SLUG = "trace-lesson";

// A free session type whose trainer works every day 09:00 to 17:00 New York time. Inserted only
// if missing, so running the script again reuses it (and books the next free time).
const SEED = [
  `INSERT OR IGNORE INTO organizations (id, slug, name, tz, created_at)
    VALUES ('traceorg', '${ORG_SLUG}', 'Trace Lacrosse', 'America/New_York', 0)`,
  `INSERT OR IGNORE INTO users (id, google_sub, email, created_at)
    VALUES ('tracetrainer', 'trace-sub', 'trace-trainer@example.com', 0)`,
  `INSERT OR IGNORE INTO memberships (org_id, user_id, role, created_at)
    VALUES ('traceorg', 'tracetrainer', 'owner', 0)`,
  `INSERT OR IGNORE INTO session_types (id, org_id, trainer_id, slug, name, minutes, price_cents,
    capacity, min_notice_hours, max_days_ahead, created_at)
    VALUES ('tracetype', 'traceorg', 'tracetrainer', '${TYPE_SLUG}', 'Trace lesson', 60, 0, 1,
    0, 60, 0)`,
  ...Array.from(
    { length: 7 },
    (_, w) => `INSERT OR IGNORE INTO availability_rules (id, trainer_id, weekday, start_local,
      end_local, tz, created_at) VALUES ('tracerule${w}', 'tracetrainer', ${w}, '09:00', '17:00',
      'America/New_York', 0)`,
  ),
];

async function main(): Promise<void> {
  console.log("Trace of one free booking on the LOCAL D1 (PLAN 8.2, 8.3).");

  console.log("\n 0. Apply migrations to the local D1 (wrangler d1 migrations apply DB --local)");
  execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "DB", "--local"], {
    stdio: "ignore",
  });

  const proxy = await getPlatformProxy<Env>({ remoteBindings: false });
  try {
    const sql = proxy.env.DB as unknown as Sql;
    await sql.batch(SEED.map((s) => sql.prepare(s)));
    const db = sql as unknown as Db;
    const env = proxy.env;
    const t: Timing = { db: 0, avail: 0 };
    const now = Math.floor(Date.now() / 1000);

    const found = await loadBookable(db, ORG_SLUG, TYPE_SLUG, utcDate(now), now, t);
    if (!found) throw new Error("trace organization or session type missing");
    const { org, st } = found;
    step(
      "GET /{org}/{session}: ONE D1 batch finds the organization and its active session type by the slugs in the URL, with the rules, overrides, busy time, occurrences and claims (C3)",
      FLOW,
      "loadBookable",
      `${org.name} (${org.tz}); ${st.name}: ${st.minutes} min, capacity ${st.capacity}, ${st.priceCents === 0 ? "free" : "paid"}`,
    );
    step(
      "  ... the batch itself",
      "src/db/public.ts",
      "loadBookerPage",
      "8 statements, one round trip",
    );

    const today = localDate(now, org.tz);
    const { slots, calendar } = await slotsAt(db, found, today, now, t);
    const slot = slots[0];
    if (!slot) throw new Error("no open time in the next 14 days");
    step(
      "Run the availability engine over those rows for 14 days from today (PLAN 8.1)",
      FLOW,
      "engineSlots",
      `${slots.length} open starts in 14 days; first: ${longWhen(slot.startAt, org.tz)}`,
    );
    step(
      "  ... the engine itself",
      "src/domain/availability.ts",
      "availability",
      "pure function, no I/O",
    );

    if (!env.FORM_TOKEN_KEY || !env.RATE_LIMIT_KEY) {
      throw new Error("No booking keys: copy .dev.vars.example to .dev.vars first.");
    }
    const formKey = env.FORM_TOKEN_KEY;
    const binding = { orgId: org.id, sessionTypeId: st.id, startAt: slot.startAt };
    const formToken = await issueFormToken(formKey, binding, now);
    step(
      "GET .../book: sign a form token for this org, session type and start (P5)",
      "src/platform/form-token.ts",
      "issueFormToken",
      "token issued (not printed)",
    );
    const valid = await checkFormToken(formKey, formToken, binding, now);
    step(
      "POST .../book: check the form token",
      "src/platform/form-token.ts",
      "checkFormToken",
      valid ? "valid" : "INVALID",
    );

    const booker = checkBooker({
      name: "Trace Parent",
      email: "trace-parent@example.com",
      phone: "",
      athlete: "Sam",
      website: "",
    });
    if (!booker.ok) throw new Error("trace booker refused");
    step(
      "Validate the form and the honeypot (PLAN 8.2 step 1)",
      "src/domain/booking-form.ts",
      "checkBooker",
      "accepted",
    );

    const net = await networkHashes(env.RATE_LIMIT_KEY, "127.0.0.1");
    step(
      "Hash the client network for the per-network limit (SEC5)",
      "src/platform/rate-limit.ts",
      "networkHashes",
      `HMACs ${net.narrow.slice(0, 8)}... and ${net.wide.slice(0, 8)}... (no IP stored)`,
    );

    console.log("\n -- bookFree runs PLAN 8.2 steps 2 to 5 and 8.3; its parts:");
    step(
      "  Step 2: the trainer's calendar",
      "src/domain/claim.ts",
      "checkCalendar",
      calendar ? `connection ${calendar.status}` : "no calendar connection: skipped",
    );
    step(
      "  Cells the booking claims",
      "src/domain/claim.ts",
      "claimPlan",
      "start minus buffer to end plus buffer, in 15 minute cells",
    );
    step(
      "  Steps 3 and 4: the claim batch (one D1 transaction)",
      "src/db/claims.ts",
      "holdSlot",
      "see the result below",
    );
    step(
      "  8.3: none -> held -> confirmed (pure)",
      "src/domain/booking-states.ts",
      "transition",
      "effects: write_calendar_event, two emails",
    );
    step(
      "  Confirm the hold and write the effects it owes, in one batch (S3)",
      "src/db/claims.ts",
      "confirmHold",
      "see the result below",
    );
    step(
      "  Run the owed effects, each once, in order (S2); also the retry path",
      "src/domain/effects.ts",
      "runOwed",
      "see the result below",
    );

    const result = await bookFree(
      db,
      { now: () => now, calendar: noCalendar, effects: WP7_HANDLERS, sleep: async () => {} },
      org,
      st,
      slot.startAt,
      booker.value,
      net,
      calendar,
      t,
    );
    if (!result.ok) throw new Error(`booking refused: ${result.reason}`);
    step(
      "bookFree: the whole of it",
      FLOW,
      "bookFree",
      `booking ${result.bookingId} ${result.confirmed ? "confirmed" : "NOT confirmed"}; effects ran: ${result.effects ? result.effects.ran.join(", ") : "deferred to the retry path"}`,
    );

    const stored = await getBookingByTokenHash(await sha256Hex(result.token), db);
    step(
      "GET /b/{token}: look the booking up by the SHA-256 of its private token (SEC3)",
      "src/db/bookings.ts",
      "getBookingByTokenHash",
      `status ${stored?.status}, ${stored?.sessionName}, ${stored ? longWhen(stored.startAt, stored.orgTz) : "?"}`,
    );
    console.log(`\nD1 time ${t.db.toFixed(1)} ms, availability ${t.avail.toFixed(1)} ms.`);
    console.log("The private link is /b/ plus a 22 character token; it is not printed here.");
  } finally {
    await proxy.dispose();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
