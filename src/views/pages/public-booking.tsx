// Copyright 1822 LACROSSE LLC
// GET /b/{token} (PLAN 9.1): the booker's private page. The .ics file, cancel, reschedule and the
// message form arrive with WP8, WP12 and WP13; until then no link to them is shown.
import { bookerPage, type OrgView, price } from "./public-parts.tsx";

export type BookingStatus = "held" | "confirmed" | "expired" | "cancelled" | "refunded";

const STATUS: Record<BookingStatus, string> = {
  held: "Held, not confirmed yet",
  confirmed: "Confirmed",
  expired: "Expired: this time was not confirmed",
  cancelled: "Cancelled",
  refunded: "Cancelled and refunded",
};

export type BookingPageProps = {
  org: OrgView;
  status: BookingStatus;
  sessionName: string;
  minutes: number;
  /** "Monday, January 7, 2030, 8:00 AM EST" */
  when: string;
  locationName: string | null;
  locationAddress: string | null;
  athleteFirstName: string | null;
  priceCents: number;
  currency: string;
};

export function bookingPage(nonce: string, p: BookingPageProps): string {
  return bookerPage(
    nonce,
    p.org,
    `Your booking | ${p.org.name}`,
    `Your booking with ${p.org.name}.`,
    <>
      <h1>Your booking</h1>
      <p>
        <strong>Status:</strong> {STATUS[p.status]}
      </p>
      <p>
        <strong>Session:</strong> {p.sessionName}, {p.minutes} min, with{" "}
        <a href={`/${p.org.slug}`}>{p.org.name}</a>
      </p>
      <p>
        <strong>When:</strong> {p.when}
      </p>
      {p.locationName ? (
        <p>
          <strong>Where:</strong> {p.locationName}
          {p.locationAddress ? `, ${p.locationAddress}` : null}
        </p>
      ) : null}
      {p.athleteFirstName ? (
        <p>
          <strong>Athlete:</strong> {p.athleteFirstName}
        </p>
      ) : null}
      <p>
        <strong>Price:</strong> {price(p.priceCents, p.currency)}
      </p>
      <p>Keep this page's address private: anyone with it can see this booking.</p>
    </>,
  );
}
