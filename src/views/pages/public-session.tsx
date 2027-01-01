// Copyright 1822 LACROSSE LLC
// GET /{org}/{session}?from= (PLAN 9.1): 14 days of starts as a day list with time links (P3),
// each time with its zone abbreviation (P4), and previous and next links.
import { type Day, DayList } from "../components/day-list.tsx";
import { Notice } from "../components/notice.tsx";
import { Pager } from "../components/pager.tsx";
import { bookerPage, type OrgView, summary } from "./public-parts.tsx";

export type SessionView = {
  slug: string;
  name: string;
  minutes: number;
  priceCents: number;
  currency: string;
  capacity: number;
  locationName: string | null;
};

export type SlotView = {
  startAt: number;
  date: string;
  day: string;
  time: string;
  abbr: string;
  seatsLeft: number;
};

export type SessionPageProps = {
  org: OrgView;
  session: SessionView;
  /** IANA zone of the organization, named once on the page. */
  tz: string;
  slots: SlotView[];
  /** Label of the 14 days shown, for example "January 7 to January 20". */
  range: string;
  currentHref: string;
  previousHref?: string;
  nextHref?: string;
  /** Shown above the times, for example when a chosen time was taken. */
  notice?: string;
};

export function sessionPage(nonce: string, p: SessionPageProps): string {
  const base = `/${p.org.slug}/${p.session.slug}`;
  const days: Day[] = [];
  for (const s of p.slots) {
    let day = days[days.length - 1];
    if (!day || day.heading !== s.day) {
      day = { heading: s.day, times: [] };
      days.push(day);
    }
    day.times.push({
      href: `${base}/book?start=${s.startAt}`,
      time: s.time,
      tz: s.abbr,
      // A time with several places says how many are left.
      note: p.session.capacity > 1 ? `${s.seatsLeft} left` : undefined,
    });
  }
  return bookerPage(
    nonce,
    p.org,
    `${p.session.name} | ${p.org.name}`,
    `Pick a time for ${p.session.name} with ${p.org.name}.`,
    <>
      <p>
        <a href={`/${p.org.slug}`}>{p.org.name}</a>
      </p>
      <h1>{p.session.name}</h1>
      <p>{summary(p.session)}</p>
      {p.notice ? <Notice kind="error" message={p.notice} /> : null}
      <p>Times are in the {p.tz} time zone.</p>
      {days.length === 0 ? <p>No open times in these two weeks.</p> : <DayList days={days} />}
      <Pager
        current={p.range}
        currentHref={p.currentHref}
        previousHref={p.previousHref}
        nextHref={p.nextHref}
      />
    </>,
  );
}
