// Copyright 1822 LACROSSE LLC
// AC-3.1: 0001_init.sql creates PLAN section 7 exactly (plus `created_at` where the listing omits it,
// per the section 7 convention), with its constraints, on the real local D1.
import { describe, expect, it } from "vitest";
import { rawSql } from "../../fixtures/db/raw.ts";

const db = rawSql;

// PLAN section 7, column for column. `+created_at` marks the convention additions.
const SECTION_7: Record<string, string[]> = {
  organizations: [
    "id",
    "slug",
    "name",
    "tz",
    "theme_primary",
    "theme_bg",
    "theme_text",
    "logo_key",
    "cancel_cutoff_hours",
    "refund_rule",
    "stripe_account_id",
    "stripe_charges_enabled",
    "marketing_consent_at",
    "created_at",
  ],
  users: ["id", "google_sub", "email", "name", "created_at"],
  memberships: ["org_id", "user_id", "role", "+created_at"],
  auth_sessions: ["token_hash", "user_id", "expires_at", "created_at"],
  calendar_connections: [
    "id",
    "user_id",
    "provider",
    "refresh_token_enc",
    "key_version",
    "status",
    "last_sync_at",
    "broken_since",
    "created_at",
  ],
  calendars: [
    "id",
    "connection_id",
    "provider_calendar_id",
    "name",
    "checks_conflicts",
    "receives_bookings",
    "sync_token",
    "watch_channel_id",
    "watch_token_hash",
    "watch_expires_at",
    "+created_at",
  ],
  busy_blocks: [
    "id",
    "calendar_id",
    "provider_event_id",
    "start_at",
    "end_at",
    "title",
    "is_laxcal",
    "+created_at",
  ],
  locations: ["id", "org_id", "name", "address", "+created_at"],
  session_types: [
    "id",
    "org_id",
    "trainer_id",
    "slug",
    "name",
    "minutes",
    "price_cents",
    "currency",
    "capacity",
    "location_id",
    "buffer_before_min",
    "buffer_after_min",
    "min_notice_hours",
    "max_days_ahead",
    "active",
    "+created_at",
  ],
  availability_rules: [
    "id",
    "trainer_id",
    "weekday",
    "start_local",
    "end_local",
    "tz",
    "valid_from",
    "valid_to",
    "+created_at",
  ],
  availability_overrides: [
    "id",
    "trainer_id",
    "local_date",
    "start_local",
    "end_local",
    "kind",
    "+created_at",
  ],
  occurrences: [
    "id",
    "session_type_id",
    "trainer_id",
    "start_at",
    "end_at",
    "capacity",
    "+created_at",
  ],
  slot_claims: ["trainer_id", "cell_start", "occurrence_id", "+created_at"],
  bookings: [
    "id",
    "occurrence_id",
    "org_id",
    "status",
    "booker_name",
    "booker_email",
    "booker_phone",
    "athlete_first_name",
    "manage_token_hash",
    "hold_expires_at",
    "price_cents_snapshot",
    "currency",
    "policy_snapshot_json",
    "stripe_session_id",
    "stripe_payment_intent_id",
    "google_event_id",
    "needs_attention",
    "needs_attention_reason",
    "created_at",
    "confirmed_at",
    "cancelled_at",
  ],
  payments: [
    "id",
    "booking_id",
    "amount_cents",
    "currency",
    "status",
    "refunded_cents",
    "stripe_payment_intent_id",
    "stripe_refund_id",
    "created_at",
  ],
  webhook_events: ["provider", "event_id", "received_at"],
  email_log: [
    "id",
    "booking_id",
    "template",
    "recipient",
    "provider_message_id",
    "status",
    "created_at",
  ],
  events: ["id", "at", "org_id", "name", "visitor_id", "props_json"],
  audit_log: ["id", "at", "actor", "action", "target", "detail_json"],
};

// WP7, migrations/0002_booking_flow.sql: additive tables beside section 7 (DM6).
const WP7_TABLES: Record<string, string[]> = {
  hold_rate_log: ["booking_id", "ip_hash", "created_at", "wide_hash"],
  booking_effects: [
    "booking_id",
    "effect",
    "seq",
    "effect_json",
    "status",
    "created_at",
    "started_at",
    "done_at",
  ],
};

const PRIMARY_KEYS: Record<string, string[]> = {
  hold_rate_log: ["booking_id"],
  booking_effects: ["booking_id", "effect"],
  memberships: ["org_id", "user_id"],
  auth_sessions: ["token_hash"],
  slot_claims: ["trainer_id", "cell_start"],
  webhook_events: ["provider", "event_id"],
};

async function columns(table: string) {
  return (
    await db
      .prepare("SELECT name, pk, dflt_value AS dflt FROM pragma_table_info(?) ORDER BY cid")
      .bind(table)
      .all<{ name: string; pk: number; dflt: string | null }>()
  ).results;
}

describe("AC-3.1: tables and columns", () => {
  it("creates exactly the section 7 tables", async () => {
    const { results } = await db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name <> 'd1_migrations' ORDER BY name",
      )
      .all<{ name: string }>();
    expect(results.map((r) => r.name)).toEqual(
      [...Object.keys(SECTION_7), ...Object.keys(WP7_TABLES)].sort(),
    );
  });

  it.each(Object.entries(WP7_TABLES))("WP7 table %s has its columns", async (table, cols) => {
    const got = await columns(table);
    expect(got.map((c) => c.name)).toEqual(cols);
    const pk = got
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name);
    expect(pk).toEqual(PRIMARY_KEYS[table]);
  });

  it("WP7: the rate log stores only 64-character hashes, and effects only two statuses", async () => {
    await expect(
      db
        .prepare(
          "INSERT INTO hold_rate_log (booking_id, ip_hash, created_at) VALUES ('x', '203.0.113.7', 1)",
        )
        .run(),
    ).rejects.toThrow(/CHECK/);
    await expect(
      db
        .prepare(
          "INSERT INTO booking_effects (booking_id, effect, seq, effect_json, status, created_at) VALUES ('x', 'e', 0, '{}', 'maybe', 1)",
        )
        .run(),
    ).rejects.toThrow(/CHECK|FOREIGN/);
  });

  it.each(Object.entries(SECTION_7))("%s has the section 7 columns", async (table, cols) => {
    const got = await columns(table);
    expect(got.map((c) => c.name)).toEqual(cols.map((c) => c.replace("+", "")));
    const pk = got
      .filter((c) => c.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((c) => c.name);
    expect(pk).toEqual(PRIMARY_KEYS[table] ?? ["id"]);
  });

  it("keeps the section 7 defaults", async () => {
    const dflt = async (t: string) =>
      Object.fromEntries(
        (await columns(t)).filter((c) => c.dflt !== null).map((c) => [c.name, c.dflt]),
      );
    expect(await dflt("organizations")).toEqual({
      cancel_cutoff_hours: "12",
      refund_rule: "'full_before_cutoff'",
      stripe_charges_enabled: "0",
    });
    expect(await dflt("calendar_connections")).toEqual({ provider: "'google'" });
    expect(await dflt("session_types")).toEqual({
      currency: "'usd'",
      capacity: "1",
      buffer_before_min: "0",
      buffer_after_min: "0",
      min_notice_hours: "12",
      max_days_ahead: "60",
      active: "1",
    });
    expect(await dflt("bookings")).toEqual({ needs_attention: "0" });
    expect(await dflt("payments")).toEqual({ refunded_cents: "0" });
    expect(await dflt("busy_blocks")).toEqual({ is_laxcal: "0" });
    expect(await dflt("calendars")).toEqual({ checks_conflicts: "0", receives_bookings: "0" });
  });

  it("has the section 7 unique keys", async () => {
    const uniques = async (t: string) => {
      const list = (
        await db
          .prepare("SELECT name FROM pragma_index_list(?) WHERE \"unique\" = 1 AND origin = 'u'")
          .bind(t)
          .all<{ name: string }>()
      ).results;
      const out: string[] = [];
      for (const ix of list) {
        const cols = (
          await db
            .prepare("SELECT name FROM pragma_index_info(?) ORDER BY seqno")
            .bind(ix.name)
            .all<{ name: string }>()
        ).results;
        out.push(cols.map((c) => c.name).join(","));
      }
      return out.sort();
    };
    expect(await uniques("organizations")).toEqual(["slug"]);
    expect(await uniques("users")).toEqual(["google_sub"]);
    expect(await uniques("busy_blocks")).toEqual(["calendar_id,provider_event_id"]);
    expect(await uniques("session_types")).toEqual(["org_id,slug"]);
    expect(await uniques("occurrences")).toEqual(["session_type_id,trainer_id,start_at"]);
    expect(await uniques("bookings")).toEqual(["manage_token_hash"]);
  });

  it("every foreign key column is indexed and every reference is ON DELETE RESTRICT", async () => {
    for (const table of Object.keys(SECTION_7)) {
      const fks = (
        await db
          .prepare('SELECT "from" AS col, on_delete AS onDelete FROM pragma_foreign_key_list(?)')
          .bind(table)
          .all<{ col: string; onDelete: string }>()
      ).results;
      const leading = new Set<string>();
      const indexes = (
        await db
          .prepare("SELECT name FROM pragma_index_list(?)")
          .bind(table)
          .all<{ name: string }>()
      ).results;
      for (const ix of indexes) {
        const first = await db
          .prepare("SELECT name FROM pragma_index_info(?) WHERE seqno = 0")
          .bind(ix.name)
          .first<{ name: string }>();
        if (first) leading.add(first.name);
      }
      for (const fk of fks) {
        expect(fk.onDelete, `${table}.${fk.col}`).toBe("RESTRICT");
        expect(leading.has(fk.col), `${table}.${fk.col} needs an index`).toBe(true);
      }
    }
  });
});

const T = 1_900_000_000;

describe("AC-3.1: constraints", () => {
  const org = (id: string, slug: string) =>
    db
      .prepare(
        "INSERT INTO organizations (id, slug, name, tz, created_at) VALUES (?, ?, 'O', 'UTC', ?)",
      )
      .bind(id, slug, T);
  const user = (id: string) =>
    db
      .prepare(
        "INSERT INTO users (id, google_sub, email, created_at) VALUES (?, ?, 'u@example.com', ?)",
      )
      .bind(id, `sub-${id}`, T);

  it("enforces foreign keys (D1 default)", async () => {
    await expect(
      db
        .prepare(
          "INSERT INTO memberships (org_id, user_id, role, created_at) VALUES ('nope', 'nope', 'owner', ?)",
        )
        .bind(T)
        .run(),
    ).rejects.toThrow(/FOREIGN KEY/);
  });

  it("checks role, status, kind, provider and flags", async () => {
    await db.batch([org("c-org", "c-org"), user("c-user")]);
    const bad = [
      db
        .prepare(
          "INSERT INTO memberships (org_id, user_id, role, created_at) VALUES ('c-org', 'c-user', 'admin', ?)",
        )
        .bind(T),
      db
        .prepare(
          "INSERT INTO calendar_connections (id, user_id, provider, refresh_token_enc, key_version, status, created_at) VALUES ('cc', 'c-user', 'outlook', 'x', 1, 'ok', ?)",
        )
        .bind(T),
      db
        .prepare(
          "INSERT INTO calendar_connections (id, user_id, refresh_token_enc, key_version, status, created_at) VALUES ('cc', 'c-user', 'x', 1, 'broken', ?)",
        )
        .bind(T),
      db
        .prepare(
          "INSERT INTO availability_overrides (id, trainer_id, local_date, start_local, end_local, kind, created_at) VALUES ('o', 'c-user', '2030-01-01', '09:00', '10:00', 'maybe', ?)",
        )
        .bind(T),
      db
        .prepare(
          "INSERT INTO availability_rules (id, trainer_id, weekday, start_local, end_local, tz, created_at) VALUES ('r', 'c-user', 7, '09:00', '10:00', 'UTC', ?)",
        )
        .bind(T),
      db
        .prepare(
          "INSERT INTO availability_rules (id, trainer_id, weekday, start_local, end_local, tz, created_at) VALUES ('r', 'c-user', 1, '9:00', '10:00', 'UTC', ?)",
        )
        .bind(T),
      db
        .prepare(
          "INSERT INTO availability_rules (id, trainer_id, weekday, start_local, end_local, tz, created_at) VALUES ('r', 'c-user', 1, '11:00', '10:00', 'UTC', ?)",
        )
        .bind(T),
      db
        .prepare(
          "INSERT INTO webhook_events (provider, event_id, received_at) VALUES ('paypal', 'e', ?)",
        )
        .bind(T),
      db
        .prepare("INSERT INTO events (id, at, name, props_json) VALUES ('e', ?, 'x', 'not json')")
        .bind(T),
      db
        .prepare(
          "INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at) VALUES ('short', 'c-user', ?, ?)",
        )
        .bind(T, T),
      db.prepare("UPDATE organizations SET stripe_charges_enabled = 2 WHERE id = 'c-org'"),
    ];
    for (const stmt of bad) await expect(stmt.run()).rejects.toThrow(/CHECK constraint failed/);
  });

  it("DM2: booking status is one of the five, and a hold has an expiry", async () => {
    await db.batch([
      org("s-org", "s-org"),
      user("s-user"),
      db
        .prepare(
          "INSERT INTO session_types (id, org_id, trainer_id, slug, name, minutes, price_cents, created_at) VALUES ('s-st', 's-org', 's-user', 's', 'S', 60, 0, ?)",
        )
        .bind(T),
      db
        .prepare(
          "INSERT INTO occurrences (id, session_type_id, trainer_id, start_at, end_at, capacity, created_at) VALUES ('s-occ', 's-st', 's-user', ?, ?, 1, ?)",
        )
        .bind(T, T + 3600, T),
    ]);
    const insert = (id: string, status: string, hold: number | null) =>
      db
        .prepare(
          "INSERT INTO bookings (id, occurrence_id, org_id, status, booker_name, booker_email, manage_token_hash, hold_expires_at, price_cents_snapshot, currency, policy_snapshot_json, created_at) VALUES (?, 's-occ', 's-org', ?, 'B', 'b@example.com', ?, ?, 0, 'usd', '{}', ?)",
        )
        .bind(id, status, id.padEnd(64, "0"), hold, T);
    for (const s of ["held", "confirmed", "expired", "cancelled", "refunded"]) {
      await insert(`b-${s}`, s, T + 600).run();
    }
    await expect(insert("b-pending", "pending", T + 600).run()).rejects.toThrow(/CHECK/);
    await expect(insert("b-hold", "held", null).run()).rejects.toThrow(/CHECK/);
    await expect(db.prepare("DELETE FROM occurrences WHERE id = 's-occ'").run()).rejects.toThrow(
      /FOREIGN KEY/,
    );
  });

  it("slot claims sit on the 15 minute grid", async () => {
    await db.batch([user("g-user")]);
    await expect(
      db
        .prepare(
          "INSERT INTO slot_claims (trainer_id, cell_start, occurrence_id, created_at) VALUES ('g-user', 901, 'x', ?)",
        )
        .bind(T)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/);
  });

  it("D1 binds a JavaScript number as REAL; INTEGER columns still store integers", async () => {
    // Why admin.ts casts before dividing. Later queries that divide bound numbers must do the same.
    const r = await db.prepare("SELECT typeof(?) AS t, ? / 2 AS half").bind(5, 5).first();
    expect(r).toEqual({ t: "real", half: 2.5 });
    await db.batch([org("r-org", "r-org")]);
    const stored = await db
      .prepare("SELECT typeof(created_at) AS t FROM organizations WHERE id = 'r-org'")
      .first<{ t: string }>();
    expect(stored?.t).toBe("integer");
  });
});
