-- Copyright 1822 LACROSSE LLC
-- 0002_booking_flow: WP7, the public booking flow. Additive only (DM6): two new tables and one
-- new index. No existing column or table changes.

-- SEC5: 10 holds per IP per hour. One row per hold created by the claim batch (PLAN 8.2), written
-- in the same batch as the booking. `ip_hash` is HMAC-SHA256 over the client's network (the IPv4
-- address, or the /64 of an IPv6 address) keyed by the Worker secret RATE_LIMIT_KEY, as 64 hex
-- characters: no raw IP is stored, and without the key a hash cannot be matched to an address.
-- Retention: every booking POST deletes rows older than one hour in the same batch, so the table
-- only ever holds the current window. `booking_id` has no foreign key on purpose: the row outlives
-- nothing and must never block a later delete of the booking.
CREATE TABLE hold_rate_log (
  booking_id TEXT PRIMARY KEY NOT NULL,
  ip_hash TEXT NOT NULL CHECK (length(ip_hash) = 64),
  created_at INTEGER NOT NULL
);
-- Holds of one network in the last hour.
CREATE INDEX idx_hold_rate_log_ip ON hold_rate_log (ip_hash, created_at);
-- The one-hour cleanup.
CREATE INDEX idx_hold_rate_log_created ON hold_rate_log (created_at);

-- PLAN 8.3 S2: every effect of a booking transition is keyed by booking ID plus effect name. A row
-- is written before the effect runs ('running') and marked 'done' after it succeeds, so running
-- the same effect twice acts once. A failed effect's row is deleted so it can run again.
CREATE TABLE booking_effects (
  booking_id TEXT NOT NULL REFERENCES bookings (id) ON DELETE RESTRICT,
  effect TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'done')),
  created_at INTEGER NOT NULL,
  done_at INTEGER,
  PRIMARY KEY (booking_id, effect)
);

-- SEC5: 2 live holds per email. Only held rows are indexed, so the index stays small: a free
-- booking is held for the length of one request.
CREATE INDEX idx_bookings_held_email ON bookings (booker_email, hold_expires_at)
  WHERE status = 'held';
