// Copyright 1822 LACROSSE LLC
// AC-3.4: worst-case data for every budget fixture in PLAN 9.1. Each builder is deterministic and
// uses its own key, so any set of them can be seeded into one database.
//
// Text lengths are the longest the forms will accept. WP5 owns validation; these are the maxima it
// is expected to enforce (listed in the WP3 pull request): organization, session type and location
// names 80 characters, address 200, booker name 80, athlete first name 40, email 254.
import { ADMIN_EVENTS } from "../../../src/db/admin.ts";
import { DAY, FIXTURE_NOW, type Fixture, fakeHash, fid, long, pad, type Row } from "./core.ts";

export const MAX = { name: 80, address: 200, bookerName: 80, athlete: 40, email: 254 } as const;

const HOUR = 3600;
const TZ = "America/New_York";
/** 2030-01-07 is in EST (UTC-5): local 08:00 is 13:00 UTC. */
const EST = 5 * HOUR;

/** The known token of the confirmed-booking fixture (base64url of 16 bytes, SEC3) and its hash. */
export const CONFIRMED_LINK = "Zml4dHVyZS1ib29raW5nMQ"; // gitleaks:allow (fixture, not a secret)
export const LINK_HASH = "cca00b86c9e1c493cfb3d2e5bbb2598c272fea5f4f6e06451d57db50bcb9286d"; // gitleaks:allow

/**
 * The signed-in trainer of the lists fixture: scripts/budget.ts sends this cookie to measure the
 * /app pages. It exists only in a local D1 that the fixture was applied to (SEC9); not a secret.
 */
export const LISTS_SESSION = "budget-fixture-session-not-a-secret-0000000"; // gitleaks:allow
export const LISTS_SESSION_HASH =
  "eac7f530b967594561a3d03cb81563c70c49e55e163fe0173a5e1f3063830524"; // gitleaks:allow

export type OrgBase = { orgId: string; slug: string; trainerId: string; rows: Fixture["rows"] };

/** An organization with one owner who is also the trainer. */
export function orgBase(key: string, over: Partial<Row> = {}): OrgBase {
  const orgId = fid(`${key}:org`);
  const trainerId = fid(`${key}:trainer`);
  const slug = `fx-${key}`;
  return {
    orgId,
    slug,
    trainerId,
    rows: {
      organizations: [
        {
          id: orgId,
          slug,
          name: long(`Fixture Org ${key}`, MAX.name),
          tz: TZ,
          theme_primary: "#1BB1A7",
          theme_bg: "#FFFFF9",
          theme_text: "#001822",
          logo_key: null,
          cancel_cutoff_hours: 12,
          refund_rule: "full_before_cutoff",
          stripe_account_id: `acct_fixture_${key}`,
          stripe_charges_enabled: 1,
          marketing_consent_at: null,
          created_at: FIXTURE_NOW - 30 * DAY,
          ...over,
        },
      ],
      users: [
        {
          id: trainerId,
          google_sub: `fixture-sub-${key}`,
          email: `trainer-${key}@example.com`,
          name: long(`Fixture Trainer ${key}`, MAX.name),
          created_at: FIXTURE_NOW - 30 * DAY,
        },
      ],
      memberships: [
        { org_id: orgId, user_id: trainerId, role: "owner", created_at: FIXTURE_NOW - 30 * DAY },
      ],
    },
  };
}

function location(key: string, orgId: string, i: number): Row {
  return {
    id: fid(`${key}:loc:${i}`),
    org_id: orgId,
    name: long(`Fixture Field ${pad(i)}`, MAX.name),
    address: long(`${100 + i} Fixture Road, Example Town, NJ 08000`, MAX.address),
    created_at: FIXTURE_NOW - 20 * DAY,
  };
}

function sessionType(key: string, b: OrgBase, i: number, over: Partial<Row> = {}): Row {
  return {
    id: fid(`${key}:st:${i}`),
    org_id: b.orgId,
    trainer_id: b.trainerId,
    slug: `fx-session-${pad(i)}`,
    name: long(`Fixture Session ${pad(i)}`, MAX.name),
    minutes: 480,
    price_cents: 100000,
    currency: "usd",
    capacity: 100,
    location_id: fid(`${key}:loc:${i}`),
    buffer_before_min: 0,
    buffer_after_min: 0,
    min_notice_hours: 0,
    max_days_ahead: 60,
    active: 1,
    created_at: FIXTURE_NOW - 20 * DAY + i,
    ...over,
  };
}

const POLICY = JSON.stringify({ cancelCutoffHours: 12, refundRule: "full_before_cutoff" });

function booking(
  key: string,
  orgId: string,
  occurrenceId: string,
  i: number,
  over: Partial<Row> = {},
): Row {
  return {
    id: fid(`${key}:bk:${i}`),
    occurrence_id: occurrenceId,
    org_id: orgId,
    status: "confirmed",
    booker_name: long(`Fixture Booker ${pad(i, 3)}`, MAX.bookerName),
    booker_email: `booker-${key}-${pad(i, 3)}@example.com`,
    booker_phone: `+1 555 01${pad(i % 100)}`,
    athlete_first_name: long(`Athlete${pad(i, 3)}`, MAX.athlete),
    manage_token_hash: fakeHash(`${key}:bk:${i}`),
    hold_expires_at: null,
    price_cents_snapshot: 100000,
    currency: "usd",
    policy_snapshot_json: POLICY,
    stripe_session_id: null,
    stripe_payment_intent_id: null,
    google_event_id: null,
    needs_attention: 0,
    needs_attention_reason: null,
    created_at: FIXTURE_NOW - DAY + i,
    confirmed_at: FIXTURE_NOW - DAY + i,
    cancelled_at: null,
    ...over,
  };
}

function occurrence(key: string, st: Row, i: number, startAt: number, minutes: number): Row {
  return {
    id: fid(`${key}:occ:${i}`),
    session_type_id: st.id ?? null,
    trainer_id: st.trainer_id ?? null,
    start_at: startAt,
    end_at: startAt + minutes * 60,
    capacity: st.capacity ?? 1,
    created_at: FIXTURE_NOW - DAY,
  };
}

/** Rules: every weekday, local 08:00 to 18:00. With 15 minute sessions that is 40 starts a day. */
function fullWeekRules(key: string, trainerId: string): Row[] {
  return Array.from({ length: 7 }, (_, w) => ({
    id: fid(`${key}:rule:${w}`),
    trainer_id: trainerId,
    weekday: w,
    start_local: "08:00",
    end_local: "18:00",
    tz: TZ,
    valid_from: null,
    valid_to: null,
    created_at: FIXTURE_NOW - 20 * DAY,
  }));
}

/** GET /{org}: 20 active session types, each with a location, all at maximum lengths. */
export function orgPageFixture(): Fixture {
  const key = "org-page";
  const b = orgBase(key);
  return {
    name: "org-page: 20 session types",
    rows: {
      ...b.rows,
      locations: Array.from({ length: 20 }, (_, i) => location(key, b.orgId, i)),
      session_types: Array.from({ length: 20 }, (_, i) => sessionType(key, b, i)),
    },
  };
}

/**
 * WP7: the booker pages render with the real clock, and the engine drops starts beyond
 * now + max_days_ahead (PLAN 8.1 step 5). The forms allow at most 365 days; these two fixtures use
 * ten years (the schema allows any value from 1), so pages dated 2030-01-07 render from today until
 * 2036. Only the horizon differs from a form-valid session type.
 */
export const RENDER_HORIZON_DAYS = 3650;

/** The book-page fixture's start: 2030-01-07 08:00 EST, the first start of its day. */
export const BOOK_PAGE_START = FIXTURE_NOW + 8 * HOUR + EST;

export const SESSION_PAGE = { days: 14, startsPerDay: 40, minutes: 15, capacity: 8 } as const;

/**
 * GET /{org}/{session}?from=2030-01-07: 14 days with 40 starts each. Rules give the 40 starts; every
 * start also has an occurrence with one confirmed booking, so each time link carries "7 left".
 */
export function sessionPageFixture(): Fixture {
  const key = "session-page";
  const b = orgBase(key);
  const st = sessionType(key, b, 0, {
    minutes: SESSION_PAGE.minutes,
    capacity: SESSION_PAGE.capacity,
    min_notice_hours: 0,
    max_days_ahead: RENDER_HORIZON_DAYS,
  });
  const occurrences: Row[] = [];
  const bookings: Row[] = [];
  for (let d = 0; d < SESSION_PAGE.days; d++) {
    for (let k = 0; k < SESSION_PAGE.startsPerDay; k++) {
      const i = d * SESSION_PAGE.startsPerDay + k;
      const startAt = FIXTURE_NOW + d * DAY + 8 * HOUR + EST + k * 15 * 60;
      const occ = occurrence(key, st, i, startAt, SESSION_PAGE.minutes);
      occurrences.push(occ);
      bookings.push(booking(key, b.orgId, String(occ.id), i));
    }
  }
  return {
    name: "session-page: 14 days, 40 starts per day",
    rows: {
      ...b.rows,
      locations: [location(key, b.orgId, 0)],
      session_types: [st],
      availability_rules: fullWeekRules(key, b.trainerId),
      occurrences,
      bookings,
    },
  };
}

/** GET /{org}/{session}/book?start=: the longest policy (one-week cutoff) and longest texts. */
export function bookPageFixture(): Fixture {
  const key = "book-page";
  const b = orgBase(key, { cancel_cutoff_hours: 168 });
  return {
    name: "book-page: longest policy text",
    rows: {
      ...b.rows,
      locations: [location(key, b.orgId, 0)],
      // Free: until WP11 only a free session type shows the booking form (WP7 review S6).
      session_types: [
        sessionType(key, b, 0, { max_days_ahead: RENDER_HORIZON_DAYS, price_cents: 0 }),
      ],
      availability_rules: fullWeekRules(key, b.trainerId),
    },
  };
}

/** GET /b/{token}: one confirmed, paid booking with every text at its maximum length. */
export function confirmedBookingFixture(): Fixture {
  const key = "confirmed";
  const b = orgBase(key, { cancel_cutoff_hours: 168 });
  const st = sessionType(key, b, 0);
  const occ = occurrence(key, st, 0, FIXTURE_NOW + 2 * DAY + 8 * HOUR + EST, 480);
  const bk = booking(key, b.orgId, String(occ.id), 0, {
    booker_email: `${"b".repeat(MAX.email - "@example.com".length)}@example.com`,
    manage_token_hash: LINK_HASH,
    policy_snapshot_json: JSON.stringify({
      cancelCutoffHours: 168,
      refundRule: "full_before_cutoff",
    }),
    stripe_session_id: "cs_test_fixture_confirmed",
    stripe_payment_intent_id: "pi_test_fixture_confirmed",
    google_event_id: "fixture-google-event",
  });
  return {
    name: "confirmed-booking: one confirmed paid booking",
    rows: {
      ...b.rows,
      locations: [location(key, b.orgId, 0)],
      session_types: [st],
      occurrences: [occ],
      bookings: [bk],
      payments: [
        {
          id: fid(`${key}:pay:0`),
          booking_id: bk.id ?? null,
          amount_cents: 100000,
          currency: "usd",
          status: "succeeded",
          refunded_cents: 0,
          stripe_payment_intent_id: "pi_test_fixture_confirmed",
          stripe_refund_id: null,
          created_at: FIXTURE_NOW - DAY,
        },
      ],
    },
  };
}

export const WEEK_EVENTS = 60;

/**
 * GET /app?week=2030-01-07: 60 events in one week, alternating bookings (30) and the trainer's own
 * calendar events (30), one hour each, nine per day, plus rules so open slots fill the rest.
 */
export function weekFixture(): Fixture {
  const key = "week";
  const b = orgBase(key);
  const st = sessionType(key, b, 0, { minutes: 60, capacity: 1 });
  const connId = fid(`${key}:conn`);
  const calId = fid(`${key}:cal`);
  const occurrences: Row[] = [];
  const bookings: Row[] = [];
  const busy: Row[] = [];
  for (let i = 0; i < WEEK_EVENTS; i++) {
    const startAt = FIXTURE_NOW + Math.floor(i / 9) * DAY + (12 + (i % 9)) * HOUR;
    if (i % 2 === 0) {
      const occ = occurrence(key, st, i, startAt, 60);
      occurrences.push(occ);
      bookings.push(booking(key, b.orgId, String(occ.id), i));
    } else {
      busy.push({
        id: fid(`${key}:busy:${i}`),
        calendar_id: calId,
        provider_event_id: `fixture-event-${pad(i)}`,
        start_at: startAt,
        end_at: startAt + HOUR,
        title: long(`Fixture own event ${pad(i)}`, MAX.name),
        is_laxcal: 0,
        created_at: FIXTURE_NOW - DAY,
      });
    }
  }
  return {
    name: "week: 60 events in one week",
    rows: {
      ...b.rows,
      calendar_connections: [
        {
          id: connId,
          user_id: b.trainerId,
          provider: "google",
          refresh_token_enc: "fixture", // gitleaks:allow (not a ciphertext)
          key_version: 1,
          status: "ok",
          last_sync_at: FIXTURE_NOW,
          broken_since: null,
          created_at: FIXTURE_NOW - 20 * DAY,
        },
      ],
      calendars: [
        {
          id: calId,
          connection_id: connId,
          provider_calendar_id: "fixture-calendar@example.com",
          name: long("Fixture Calendar", MAX.name),
          checks_conflicts: 1,
          receives_bookings: 1,
          sync_token: null,
          watch_channel_id: null,
          watch_token_hash: null,
          watch_expires_at: null,
          created_at: FIXTURE_NOW - 20 * DAY,
        },
      ],
      busy_blocks: busy,
      locations: [location(key, b.orgId, 0)],
      session_types: [st],
      availability_rules: fullWeekRules(key, b.trainerId),
      occurrences,
      bookings,
    },
  };
}

export const BOOKINGS_PAGE = { total: 60, needsAttention: 5 } as const;

/**
 * GET /app/bookings?page=1: 60 bookings so page 1 is full (25 rows) and the pager has a next page.
 * The newest 5 need attention (long reasons); some are cancelled or refunded.
 */
export function bookingsPageFixture(): Fixture {
  const key = "bookings-page";
  const b = orgBase(key);
  const st = sessionType(key, b, 0, { minutes: 60, capacity: 1 });
  const occurrences: Row[] = [];
  const bookings: Row[] = [];
  for (let i = 0; i < BOOKINGS_PAGE.total; i++) {
    const occ = occurrence(
      key,
      st,
      i,
      FIXTURE_NOW + Math.floor(i / 8) * DAY + (12 + (i % 8)) * HOUR,
      60,
    );
    occurrences.push(occ);
    const status = i % 10 === 3 ? "cancelled" : i % 10 === 7 ? "refunded" : "confirmed";
    const attention = i >= BOOKINGS_PAGE.total - BOOKINGS_PAGE.needsAttention;
    bookings.push(
      booking(key, b.orgId, String(occ.id), i, {
        status,
        cancelled_at: status === "confirmed" ? null : FIXTURE_NOW - DAY + i + 60,
        needs_attention: attention ? 1 : 0,
        needs_attention_reason: attention ? long("Calendar event changed in Google", 200) : null,
      }),
    );
  }
  return {
    name: "bookings-page: 25 rows and a next page",
    rows: {
      ...b.rows,
      locations: [location(key, b.orgId, 0)],
      session_types: [st],
      occurrences,
      bookings,
    },
  };
}

export const LIST_ROWS = 20;

/**
 * GET /app/sessions, /app/hours, /app/settings: 20 rows of each list: session types, locations,
 * availability rules, overrides and members.
 */
export function listsFixture(): Fixture {
  const key = "lists";
  const b = orgBase(key);
  const members: Row[] = [];
  const memberships: Row[] = [];
  for (let i = 1; i < LIST_ROWS; i++) {
    const id = fid(`${key}:member:${i}`);
    members.push({
      id,
      google_sub: `fixture-sub-${key}-${i}`,
      email: `member-${pad(i)}@example.com`,
      name: long(`Fixture Member ${pad(i)}`, MAX.name),
      created_at: FIXTURE_NOW - 10 * DAY,
    });
    memberships.push({
      org_id: b.orgId,
      user_id: id,
      role: "trainer",
      created_at: FIXTURE_NOW - 10 * DAY,
    });
  }
  return {
    name: "lists: 20 rows",
    rows: {
      organizations: b.rows.organizations,
      users: [...(b.rows.users ?? []), ...members],
      memberships: [...(b.rows.memberships ?? []), ...memberships],
      auth_sessions: [
        {
          token_hash: LISTS_SESSION_HASH,
          user_id: b.trainerId,
          expires_at: FIXTURE_NOW + 30 * DAY,
          created_at: FIXTURE_NOW,
        },
      ],
      locations: Array.from({ length: LIST_ROWS }, (_, i) => location(key, b.orgId, i)),
      session_types: Array.from({ length: LIST_ROWS }, (_, i) =>
        sessionType(key, b, i, { active: i % 4 === 3 ? 0 : 1 }),
      ),
      availability_rules: Array.from({ length: LIST_ROWS }, (_, i) => ({
        id: fid(`${key}:rule:${i}`),
        trainer_id: b.trainerId,
        weekday: i % 7,
        start_local: `${pad(6 + Math.floor(i / 7) * 5)}:00`,
        end_local: `${pad(10 + Math.floor(i / 7) * 5)}:00`,
        tz: TZ,
        valid_from: "2030-01-01",
        valid_to: "2030-12-31",
        created_at: FIXTURE_NOW - 10 * DAY,
      })),
      availability_overrides: Array.from({ length: LIST_ROWS }, (_, i) => ({
        id: fid(`${key}:ovr:${i}`),
        trainer_id: b.trainerId,
        local_date: `2030-01-${pad(8 + i)}`,
        start_local: "06:00",
        end_local: "22:00",
        kind: i % 2 === 0 ? "closed" : "open",
        created_at: FIXTURE_NOW - 10 * DAY,
      })),
    },
  };
}

export const ADMIN_WEEKS = 26;
/** First week of the admin fixture: 26 weeks before FIXTURE_NOW. */
export const ADMIN_FROM = FIXTURE_NOW - ADMIN_WEEKS * 7 * DAY;

/** Expected count for one week and event name; every count is at least 1. */
export function adminCount(week: number, nameIndex: number): number {
  return ((week * 7 + nameIndex * 3) % 11) + 1;
}

/** GET /admin: 26 weeks of the five counted events, each week and name non-zero. */
export function adminFixture(): Fixture {
  const key = "admin";
  const b = orgBase(key);
  const events: Row[] = [];
  for (let w = 0; w < ADMIN_WEEKS; w++) {
    ADMIN_EVENTS.forEach((name, n) => {
      for (let c = 0; c < adminCount(w, n); c++) {
        events.push({
          id: fid(`${key}:ev:${w}:${n}:${c}`),
          at: ADMIN_FROM + w * 7 * DAY + n * HOUR + c * 60,
          org_id: name === "trainer_signed_up" ? null : b.orgId,
          name,
          visitor_id: null,
          props_json: null,
        });
      }
    });
  }
  return { name: "admin: 26 weeks", rows: { ...b.rows, events } };
}

/** Every budget fixture by the name later work packages register in scripts/pages.json. */
export const BUDGET_FIXTURES = {
  "org-page": orgPageFixture,
  "session-page": sessionPageFixture,
  "book-page": bookPageFixture,
  "confirmed-booking": confirmedBookingFixture,
  week: weekFixture,
  "bookings-page": bookingsPageFixture,
  lists: listsFixture,
  admin: adminFixture,
} as const;
