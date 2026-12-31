// Copyright 1822 LACROSSE LLC
// AC-3.3: two organizations with rows in every table, built the same way so that every query has
// a twin row in the other organization (same slugs, same times). Trainer "shared" works for both.
import { DAY, FIXTURE_NOW, type Fixture, fakeHash, fid, type Row } from "./core.ts";

const HOUR = 3600;
const TZ = "America/New_York";

export type OrgIds = {
  key: "a" | "b";
  orgId: string;
  ownerId: string;
  locationId: string;
  sessionTypeId: string;
  sharedSessionTypeId: string;
  /** Every id of a row that belongs to this organization alone. */
  ownIds: string[];
};

export const SHARED_TRAINER = fid("iso:shared");
export const SESSION_SLUG = "private-lesson";

function user(id: string, label: string): Row {
  return {
    id,
    google_sub: `iso-sub-${label}`,
    email: `${label}@example.com`,
    name: `Iso ${label}`,
    created_at: FIXTURE_NOW - 30 * DAY,
  };
}

function orgRows(k: "a" | "b"): { ids: OrgIds; rows: Fixture["rows"] } {
  const p = (s: string) => fid(`iso:${k}:${s}`);
  const orgId = p("org");
  const ownerId = p("owner");
  const locationId = p("loc");
  const sessionTypeId = p("st");
  const sharedSessionTypeId = p("st-shared");
  const connId = p("conn");
  const calId = p("cal");
  const start = FIXTURE_NOW + DAY + 14 * HOUR;
  const own: Row[] = [];
  const st = (id: string, slug: string, trainer: string): Row => ({
    id,
    org_id: orgId,
    trainer_id: trainer,
    slug,
    name: `Iso ${k} ${slug}`,
    minutes: 60,
    price_cents: 0,
    currency: "usd",
    capacity: 2,
    location_id: locationId,
    created_at: FIXTURE_NOW - 20 * DAY,
  });
  const occ = (id: string, stId: string, trainer: string, at: number): Row => ({
    id,
    session_type_id: stId,
    trainer_id: trainer,
    start_at: at,
    end_at: at + HOUR,
    capacity: 2,
    created_at: FIXTURE_NOW - DAY,
  });
  const booking = (id: string, occId: string, status: string, hold: number | null): Row => ({
    id,
    occurrence_id: occId,
    org_id: orgId,
    status,
    booker_name: `Iso ${k} booker ${id.slice(0, 4)}`,
    booker_email: `booker-${k}@example.com`,
    booker_phone: "+1 555 0100",
    athlete_first_name: `Iso${k}`,
    manage_token_hash: fakeHash(id),
    hold_expires_at: hold,
    price_cents_snapshot: 0,
    currency: "usd",
    policy_snapshot_json: "{}",
    needs_attention: k === "b" ? 1 : 0,
    created_at: FIXTURE_NOW - HOUR,
  });
  // Org A's shared-trainer occurrence starts an hour later than org B's, so their claims differ.
  const sharedAt = start + (k === "a" ? 4 : 6) * HOUR;
  const rows: Fixture["rows"] = {
    organizations: [
      {
        id: orgId,
        slug: `iso-${k}`,
        name: `Iso org ${k}`,
        tz: TZ,
        created_at: FIXTURE_NOW - 30 * DAY,
      },
    ],
    users: [user(ownerId, `iso-owner-${k}`)],
    memberships: [
      { org_id: orgId, user_id: ownerId, role: "owner", created_at: FIXTURE_NOW - 30 * DAY },
      {
        org_id: orgId,
        user_id: SHARED_TRAINER,
        role: "trainer",
        created_at: FIXTURE_NOW - 30 * DAY,
      },
    ],
    auth_sessions: [
      {
        token_hash: fakeHash(`iso:${k}:session`),
        user_id: ownerId,
        expires_at: FIXTURE_NOW + 30 * DAY,
        created_at: FIXTURE_NOW,
      },
    ],
    calendar_connections: [
      {
        id: connId,
        user_id: ownerId,
        refresh_token_enc: "fixture", // gitleaks:allow (not a ciphertext)
        key_version: 1,
        status: "ok",
        created_at: FIXTURE_NOW - 20 * DAY,
      },
    ],
    calendars: [
      {
        id: calId,
        connection_id: connId,
        provider_calendar_id: `iso-${k}@example.com`,
        name: `Iso ${k}`,
        checks_conflicts: 1,
        receives_bookings: 1,
        created_at: FIXTURE_NOW - 20 * DAY,
      },
    ],
    busy_blocks: [
      {
        id: p("busy"),
        calendar_id: calId,
        provider_event_id: `iso-${k}-1`,
        start_at: start + 2 * HOUR,
        end_at: start + 3 * HOUR,
        title: `Iso ${k} dentist`,
        is_laxcal: 0,
        created_at: FIXTURE_NOW - DAY,
      },
    ],
    locations: [
      {
        id: locationId,
        org_id: orgId,
        name: `Iso ${k} field`,
        address: `${k} Example Road`,
        created_at: FIXTURE_NOW - 20 * DAY,
      },
    ],
    session_types: [
      st(sessionTypeId, SESSION_SLUG, ownerId),
      st(sharedSessionTypeId, "group-clinic", SHARED_TRAINER),
    ],
    availability_rules: [
      {
        id: p("rule"),
        trainer_id: ownerId,
        weekday: 1,
        start_local: "09:00",
        end_local: "17:00",
        tz: TZ,
        created_at: FIXTURE_NOW - 20 * DAY,
      },
    ],
    availability_overrides: [
      {
        id: p("ovr"),
        trainer_id: ownerId,
        local_date: "2030-01-08",
        start_local: "09:00",
        end_local: "12:00",
        kind: "closed",
        created_at: FIXTURE_NOW - 20 * DAY,
      },
    ],
    occurrences: [
      occ(p("occ"), sessionTypeId, ownerId, start),
      occ(p("occ-shared"), sharedSessionTypeId, SHARED_TRAINER, sharedAt),
    ],
    slot_claims: [
      ...[0, 1, 2, 3].map((c) => ({
        trainer_id: ownerId,
        cell_start: start + c * 900,
        occurrence_id: p("occ"),
        created_at: FIXTURE_NOW - HOUR,
      })),
      ...[0, 1, 2, 3].map((c) => ({
        trainer_id: SHARED_TRAINER,
        cell_start: sharedAt + c * 900,
        occurrence_id: p("occ-shared"),
        created_at: FIXTURE_NOW - HOUR,
      })),
    ],
    bookings: [
      booking(p("bk-confirmed"), p("occ"), "confirmed", null),
      booking(p("bk-held"), p("occ"), "held", FIXTURE_NOW + 600),
      booking(p("bk-cancelled"), p("occ"), "cancelled", null),
      booking(p("bk-shared"), p("occ-shared"), "confirmed", null),
    ],
    payments: [
      {
        id: p("pay"),
        booking_id: p("bk-confirmed"),
        amount_cents: 0,
        currency: "usd",
        status: "succeeded",
        created_at: FIXTURE_NOW - HOUR,
      },
    ],
    email_log: [
      {
        id: p("mail"),
        booking_id: p("bk-confirmed"),
        template: "booking_confirmed",
        recipient: `booker-${k}@example.com`,
        status: "sent",
        created_at: FIXTURE_NOW - HOUR,
      },
    ],
    events: [
      {
        id: p("ev"),
        at: FIXTURE_NOW - HOUR,
        org_id: orgId,
        name: "page_view_org",
        visitor_id: `v-${k}`,
        props_json: "{}",
      },
    ],
  };
  for (const list of Object.values(rows))
    for (const r of list ?? []) if (typeof r.id === "string") own.push(r);
  return {
    ids: {
      key: k,
      orgId,
      ownerId,
      locationId,
      sessionTypeId,
      sharedSessionTypeId,
      ownIds: own.map((r) => String(r.id)),
    },
    rows,
  };
}

export function isolationFixture(): { a: OrgIds; b: OrgIds; fixture: Fixture } {
  const a = orgRows("a");
  const b = orgRows("b");
  const rows: Fixture["rows"] = {};
  for (const part of [a.rows, b.rows]) {
    for (const [t, list] of Object.entries(part)) {
      const key = t as keyof Fixture["rows"];
      rows[key] = [...(rows[key] ?? []), ...(list ?? [])];
    }
  }
  rows.users = [user(SHARED_TRAINER, "iso-shared"), ...(rows.users ?? [])];
  return { a: a.ids, b: b.ids, fixture: { name: "isolation: two organizations", rows } };
}
