-- Copyright 1822 LACROSSE LLC
-- 0001_init: the PLAN section 7 data model.
--
-- Conventions (PLAN section 7):
--  - Text primary keys: 16 random bytes, base32 (26 characters). See src/db/ids.ts.
--  - Instants are INTEGER unix seconds in UTC. Local wall times are 'HH:MM' text plus an IANA tz
--    (DM1). Local dates are 'YYYY-MM-DD' text.
--  - Money is INTEGER cents plus `currency`.
--  - Every table has `created_at` (INTEGER unix seconds). webhook_events uses `received_at` and
--    events / audit_log use `at` as their creation time, so they get no second column.
--  - Token columns hold only the SHA-256 of the token as 64 lowercase hex characters (SEC2, SEC3).
--  - Foreign keys: D1 enforces them on every query and migration, equivalent to
--    `PRAGMA foreign_keys = on`, and a query cannot turn that off.
--    https://developers.cloudflare.com/d1/sql-api/foreign-keys/
--    Every reference is ON DELETE RESTRICT: nothing is deleted by cascade. Code that deletes a
--    parent deletes its children first, on purpose.
--  - Every foreign key column is indexed (alone or as the first column of an index), so a parent
--    delete or update never scans the child table.
--  - Additive first (DM6): later changes add columns and tables; they never rewrite these.

-- organizations ---------------------------------------------------------------------------------
CREATE TABLE organizations (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  tz TEXT NOT NULL,
  theme_primary TEXT,
  theme_bg TEXT,
  theme_text TEXT,
  logo_key TEXT, -- gitleaks:allow (a column name, not a secret)
  cancel_cutoff_hours INTEGER NOT NULL DEFAULT 12 CHECK (cancel_cutoff_hours >= 0),
  refund_rule TEXT NOT NULL DEFAULT 'full_before_cutoff',
  stripe_account_id TEXT,
  stripe_charges_enabled INTEGER NOT NULL DEFAULT 0 CHECK (stripe_charges_enabled IN (0, 1)),
  marketing_consent_at INTEGER,
  created_at INTEGER NOT NULL
);

-- users, memberships, sessions ------------------------------------------------------------------
CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE memberships (
  org_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE RESTRICT,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN ('owner', 'trainer')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (org_id, user_id)
);
-- Organizations of a signed-in user. Also the user_id foreign key index.
CREATE INDEX idx_memberships_user ON memberships (user_id);

CREATE TABLE auth_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK (length(token_hash) = 64),
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_auth_sessions_user ON auth_sessions (user_id);

-- calendars ---------------------------------------------------------------------------------------
CREATE TABLE calendar_connections (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  provider TEXT NOT NULL DEFAULT 'google' CHECK (provider IN ('google')),
  refresh_token_enc TEXT NOT NULL,
  key_version INTEGER NOT NULL CHECK (key_version >= 1),
  status TEXT NOT NULL CHECK (status IN ('ok', 'needs_reconnect')),
  last_sync_at INTEGER,
  broken_since INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_calendar_connections_user ON calendar_connections (user_id);

CREATE TABLE calendars (
  id TEXT PRIMARY KEY NOT NULL,
  connection_id TEXT NOT NULL REFERENCES calendar_connections (id) ON DELETE RESTRICT,
  provider_calendar_id TEXT NOT NULL,
  name TEXT NOT NULL,
  checks_conflicts INTEGER NOT NULL DEFAULT 0 CHECK (checks_conflicts IN (0, 1)),
  receives_bookings INTEGER NOT NULL DEFAULT 0 CHECK (receives_bookings IN (0, 1)),
  sync_token TEXT,
  watch_channel_id TEXT,
  watch_token_hash TEXT CHECK (watch_token_hash IS NULL OR length(watch_token_hash) = 64),
  watch_expires_at INTEGER,
  created_at INTEGER NOT NULL
);
-- Conflict calendars of a trainer. Also the connection_id foreign key index.
CREATE INDEX idx_calendars_connection ON calendars (connection_id, checks_conflicts);

CREATE TABLE busy_blocks (
  id TEXT PRIMARY KEY NOT NULL,
  calendar_id TEXT NOT NULL REFERENCES calendars (id) ON DELETE RESTRICT,
  provider_event_id TEXT NOT NULL,
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  title TEXT,
  is_laxcal INTEGER NOT NULL DEFAULT 0 CHECK (is_laxcal IN (0, 1)),
  created_at INTEGER NOT NULL,
  CHECK (end_at >= start_at),
  UNIQUE (calendar_id, provider_event_id)
);
-- Busy blocks of a calendar overlapping a time range (availability and the week view). The search
-- is on end_at > range start, so past blocks are never read.
CREATE INDEX idx_busy_blocks_calendar_end ON busy_blocks (calendar_id, end_at);

-- session types ---------------------------------------------------------------------------------
CREATE TABLE locations (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  address TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_locations_org ON locations (org_id, name);

CREATE TABLE session_types (
  id TEXT PRIMARY KEY NOT NULL,
  org_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE RESTRICT,
  trainer_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  minutes INTEGER NOT NULL CHECK (minutes > 0),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'usd',
  capacity INTEGER NOT NULL DEFAULT 1 CHECK (capacity >= 1),
  location_id TEXT REFERENCES locations (id) ON DELETE RESTRICT,
  buffer_before_min INTEGER NOT NULL DEFAULT 0 CHECK (buffer_before_min >= 0),
  buffer_after_min INTEGER NOT NULL DEFAULT 0 CHECK (buffer_after_min >= 0),
  min_notice_hours INTEGER NOT NULL DEFAULT 12 CHECK (min_notice_hours >= 0),
  max_days_ahead INTEGER NOT NULL DEFAULT 60 CHECK (max_days_ahead >= 1),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at INTEGER NOT NULL,
  UNIQUE (org_id, slug)
);
-- Active session types of an organization, by name (GET /{org}).
CREATE INDEX idx_session_types_org_active ON session_types (org_id, active, name);
CREATE INDEX idx_session_types_trainer ON session_types (trainer_id);
CREATE INDEX idx_session_types_location ON session_types (location_id);

-- availability ------------------------------------------------------------------------------------
-- weekday: 0 = Sunday ... 6 = Saturday (JavaScript getDay and SQLite strftime('%w')).
CREATE TABLE availability_rules (
  id TEXT PRIMARY KEY NOT NULL,
  trainer_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_local TEXT NOT NULL CHECK (
    start_local GLOB '[0-2][0-9]:[0-5][0-9]' AND start_local BETWEEN '00:00' AND '23:59'
  ),
  end_local TEXT NOT NULL CHECK (
    end_local GLOB '[0-2][0-9]:[0-5][0-9]' AND end_local BETWEEN '00:00' AND '24:00'
  ),
  tz TEXT NOT NULL,
  valid_from TEXT CHECK (valid_from IS NULL OR valid_from GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  valid_to TEXT CHECK (valid_to IS NULL OR valid_to GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  created_at INTEGER NOT NULL,
  CHECK (start_local < end_local),
  CHECK (valid_from IS NULL OR valid_to IS NULL OR valid_from <= valid_to)
);
CREATE INDEX idx_availability_rules_trainer ON availability_rules (trainer_id, weekday, start_local);

CREATE TABLE availability_overrides (
  id TEXT PRIMARY KEY NOT NULL,
  trainer_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  local_date TEXT NOT NULL CHECK (local_date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  start_local TEXT NOT NULL CHECK (
    start_local GLOB '[0-2][0-9]:[0-5][0-9]' AND start_local BETWEEN '00:00' AND '23:59'
  ),
  end_local TEXT NOT NULL CHECK (
    end_local GLOB '[0-2][0-9]:[0-5][0-9]' AND end_local BETWEEN '00:00' AND '24:00'
  ),
  kind TEXT NOT NULL CHECK (kind IN ('open', 'closed')),
  created_at INTEGER NOT NULL,
  CHECK (start_local < end_local)
);
CREATE INDEX idx_availability_overrides_trainer_date
  ON availability_overrides (trainer_id, local_date, start_local);

-- occurrences and claims --------------------------------------------------------------------------
CREATE TABLE occurrences (
  id TEXT PRIMARY KEY NOT NULL,
  session_type_id TEXT NOT NULL REFERENCES session_types (id) ON DELETE RESTRICT,
  trainer_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity >= 1),
  created_at INTEGER NOT NULL,
  CHECK (end_at > start_at),
  UNIQUE (session_type_id, trainer_id, start_at)
);
-- Occurrences of a session type in a time range, with live seat counts (GET /{org}/{session}).
CREATE INDEX idx_occurrences_session_start ON occurrences (session_type_id, start_at);
-- Occurrences of a trainer in a week (GET /app?week=). Also the trainer_id foreign key index.
CREATE INDEX idx_occurrences_trainer_start ON occurrences (trainer_id, start_at);

-- cell_start is on the 15 minute grid (900 seconds).
CREATE TABLE slot_claims (
  trainer_id TEXT NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
  cell_start INTEGER NOT NULL CHECK (cell_start % 900 = 0),
  occurrence_id TEXT NOT NULL REFERENCES occurrences (id) ON DELETE RESTRICT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (trainer_id, cell_start)
);
CREATE INDEX idx_slot_claims_occurrence ON slot_claims (occurrence_id);

-- bookings and money ------------------------------------------------------------------------------
-- DM2: status values. DM5: a live booking is `confirmed`, or `held` with hold_expires_at > now.
CREATE TABLE bookings (
  id TEXT PRIMARY KEY NOT NULL,
  occurrence_id TEXT NOT NULL REFERENCES occurrences (id) ON DELETE RESTRICT,
  org_id TEXT NOT NULL REFERENCES organizations (id) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('held', 'confirmed', 'expired', 'cancelled', 'refunded')),
  booker_name TEXT NOT NULL,
  booker_email TEXT NOT NULL,
  booker_phone TEXT,
  athlete_first_name TEXT,
  manage_token_hash TEXT NOT NULL UNIQUE CHECK (length(manage_token_hash) = 64),
  hold_expires_at INTEGER,
  price_cents_snapshot INTEGER NOT NULL CHECK (price_cents_snapshot >= 0),
  currency TEXT NOT NULL,
  policy_snapshot_json TEXT NOT NULL CHECK (json_valid(policy_snapshot_json)),
  stripe_session_id TEXT,
  stripe_payment_intent_id TEXT,
  google_event_id TEXT,
  needs_attention INTEGER NOT NULL DEFAULT 0 CHECK (needs_attention IN (0, 1)),
  needs_attention_reason TEXT,
  created_at INTEGER NOT NULL,
  confirmed_at INTEGER,
  cancelled_at INTEGER,
  CHECK (status <> 'held' OR hold_expires_at IS NOT NULL)
);
-- Live seat count of an occurrence (DM5). Also the occurrence_id foreign key index.
CREATE INDEX idx_bookings_occurrence_live ON bookings (occurrence_id, status, hold_expires_at);
-- Bookings page: one organization, needs attention first, newest first (GET /app/bookings).
CREATE INDEX idx_bookings_org_page ON bookings (org_id, needs_attention, created_at, id);

CREATE TABLE payments (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT NOT NULL REFERENCES bookings (id) ON DELETE RESTRICT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  currency TEXT NOT NULL,
  status TEXT NOT NULL,
  refunded_cents INTEGER NOT NULL DEFAULT 0 CHECK (refunded_cents BETWEEN 0 AND amount_cents),
  stripe_payment_intent_id TEXT,
  stripe_refund_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_payments_booking ON payments (booking_id);

-- webhooks, email, events, audit ------------------------------------------------------------------
CREATE TABLE webhook_events (
  provider TEXT NOT NULL CHECK (provider IN ('stripe', 'google')),
  event_id TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  PRIMARY KEY (provider, event_id)
);

-- booking_id is NULL for trainer emails that are not about one booking.
CREATE TABLE email_log (
  id TEXT PRIMARY KEY NOT NULL,
  booking_id TEXT REFERENCES bookings (id) ON DELETE RESTRICT,
  template TEXT NOT NULL,
  recipient TEXT NOT NULL,
  provider_message_id TEXT,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_email_log_booking ON email_log (booking_id);

-- DM3: no booker name, email or phone in any column, props_json included.
-- org_id is NULL for events that happen before an organization exists.
CREATE TABLE events (
  id TEXT PRIMARY KEY NOT NULL,
  at INTEGER NOT NULL,
  org_id TEXT REFERENCES organizations (id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  visitor_id TEXT,
  props_json TEXT CHECK (props_json IS NULL OR json_valid(props_json))
);
-- Admin weekly counts by event name (GET /admin).
CREATE INDEX idx_events_name_at ON events (name, at);
-- Events of one organization. Also the org_id foreign key index.
CREATE INDEX idx_events_org_at ON events (org_id, at);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY NOT NULL,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT,
  detail_json TEXT CHECK (detail_json IS NULL OR json_valid(detail_json))
);
