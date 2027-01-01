// Copyright 1822 LACROSSE LLC
// WP7 test data: an organization whose one trainer has weekday hours and free session types.
// Deterministic, like the other fixtures; each caller passes its own key so several coexist.
import { DAY, FIXTURE_NOW, type Fixture, fid, type Row } from "./core.ts";

export const BOOKING_TZ = "America/New_York";

export type TypeSpec = {
  slug: string;
  minutes: number;
  capacity?: number;
  priceCents?: number;
  bufferBeforeMin?: number;
  bufferAfterMin?: number;
  minNoticeHours?: number;
  active?: 0 | 1;
};

export type BookingOrg = {
  orgId: string;
  slug: string;
  trainerId: string;
  typeIds: Record<string, string>;
  fixture: Fixture;
};

/**
 * `o-<key>` with trainer `<key>` who works every day 09:00 to 17:00 New York time, and the given
 * session types. Free by default, no notice, 60 days ahead.
 */
export function bookingOrg(key: string, types: TypeSpec[]): BookingOrg {
  const orgId = fid(`${key}:org`);
  const trainerId = fid(`${key}:trainer`);
  const slug = `o-${key}`;
  const typeIds: Record<string, string> = {};
  const sessionTypes: Row[] = types.map((t) => {
    const id = fid(`${key}:st:${t.slug}`);
    typeIds[t.slug] = id;
    return {
      id,
      org_id: orgId,
      trainer_id: trainerId,
      slug: t.slug,
      name: `Session ${t.slug}`,
      minutes: t.minutes,
      price_cents: t.priceCents ?? 0,
      currency: "usd",
      capacity: t.capacity ?? 1,
      location_id: fid(`${key}:loc`),
      buffer_before_min: t.bufferBeforeMin ?? 0,
      buffer_after_min: t.bufferAfterMin ?? 0,
      min_notice_hours: t.minNoticeHours ?? 0,
      max_days_ahead: 60,
      active: t.active ?? 1,
      created_at: FIXTURE_NOW - DAY,
    };
  });
  return {
    orgId,
    slug,
    trainerId,
    typeIds,
    fixture: {
      name: `booking ${key}`,
      rows: {
        organizations: [
          {
            id: orgId,
            slug,
            name: `Org ${key}`,
            tz: BOOKING_TZ,
            cancel_cutoff_hours: 24,
            stripe_charges_enabled: 1,
            created_at: FIXTURE_NOW - DAY,
          },
        ],
        users: [
          {
            id: trainerId,
            google_sub: `sub-${key}`,
            email: `trainer-${key}@example.com`,
            created_at: FIXTURE_NOW - DAY,
          },
        ],
        memberships: [
          { org_id: orgId, user_id: trainerId, role: "owner", created_at: FIXTURE_NOW - DAY },
        ],
        locations: [
          {
            id: fid(`${key}:loc`),
            org_id: orgId,
            name: `Field ${key}`,
            address: "1 Example Road",
            created_at: FIXTURE_NOW - DAY,
          },
        ],
        session_types: sessionTypes,
        availability_rules: Array.from({ length: 7 }, (_, w) => ({
          id: fid(`${key}:rule:${w}`),
          trainer_id: trainerId,
          weekday: w,
          start_local: "09:00",
          end_local: "17:00",
          tz: BOOKING_TZ,
          valid_from: null,
          valid_to: null,
          created_at: FIXTURE_NOW - DAY,
        })),
      },
    },
  };
}

/** 2030-01-08 09:00 EST (14:00 UTC), a Tuesday: the first start of the fixture's second day. */
export const TUESDAY_9AM = FIXTURE_NOW + DAY + 14 * 3600;
