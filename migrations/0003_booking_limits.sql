-- Copyright 1822 LACROSSE LLC
-- 0003_booking_limits: WP7 security review. Additive only (DM6).

-- SEC5, wider bucket: besides the /64 (or IPv4 address) in ip_hash, each hold also records the
-- HMAC of its IPv6 /48 (an IPv4 address is its own /48 bucket), keyed by RATE_LIMIT_KEY like
-- ip_hash. One /48 holds 65,536 /64s, so the per-/64 limit alone does not stop one subscriber.
-- NULL only for rows written before this migration; those leave the window within an hour.
ALTER TABLE hold_rate_log ADD COLUMN wide_hash TEXT
  CHECK (wide_hash IS NULL OR length(wide_hash) = 64);
CREATE INDEX idx_hold_rate_log_wide ON hold_rate_log (wide_hash, created_at);

-- SEC5, per email per organization: live holds and upcoming confirmed bookings of one booker
-- email in one organization are counted by the claim batch.
CREATE INDEX idx_bookings_org_email ON bookings (org_id, booker_email, status);
