// Copyright 1822 LACROSSE LLC
// Showing instants to a booker (P3, P4): the local date, a day heading, a wall time and the zone
// abbreviation in force at that instant. Pure: `Intl` only, no clock, no I/O.
//
// A page lists up to 14 days of 40 starts (560 times). Asking Intl about every one would cost more
// than the render budget (C3), so Intl is asked twice per local day (its first and last start): when
// both have the same UTC offset and abbreviation, every start between them has them too (no zone
// changes its offset twice in a day) and the rest is arithmetic. A day with a change is described
// start by start.

export type Described = {
  startAt: number;
  /** Local calendar date, 'YYYY-MM-DD'. */
  date: string;
  /** For example "Monday, January 7". */
  day: string;
  /** For example "8:00 AM". */
  time: string;
  /** P4: for example "EST". Zones without an abbreviation in en-US read like "GMT+5:30". */
  abbr: string;
};

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/**
 * Formatters by zone, kept for the life of the isolate: a formatter is a pure function of the zone
 * name and holds no request data. `null` marks a name Intl does not know. Emptied past 64 names.
 */
const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatterFor(tz: string): Intl.DateTimeFormat | null {
  let fmt = formatters.get(tz);
  if (fmt === undefined) {
    try {
      fmt = new Intl.DateTimeFormat("en-US", {
        timeZone: tz,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
        timeZoneName: "short",
      });
    } catch {
      fmt = null;
    }
    if (formatters.size >= 64) formatters.clear();
    formatters.set(tz, fmt);
  }
  return fmt;
}

type ZoneAt = { offset: number; abbr: string };

/** UTC offset (seconds) and abbreviation at instant `t`. An unknown zone reads as UTC. */
export function zoneAt(t: number, tz: string): ZoneAt {
  const fmt = formatterFor(tz);
  if (fmt === null) return { offset: 0, abbr: "UTC" };
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(t * 1000)) parts[p.type] = p.value;
  const wall =
    Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    ) / 1000;
  // timeZoneName is always present: the formatter asks for it.
  return { offset: wall - t, abbr: String(parts.timeZoneName) };
}

const pad2 = (n: number) => String(n).padStart(2, "0");

function describeWith(t: number, z: ZoneAt): Described {
  const wall = new Date((t + z.offset) * 1000);
  const h = wall.getUTCHours();
  return {
    startAt: t,
    date: `${wall.getUTCFullYear()}-${pad2(wall.getUTCMonth() + 1)}-${pad2(wall.getUTCDate())}`,
    day: `${WEEKDAYS[wall.getUTCDay()]}, ${MONTHS[wall.getUTCMonth()]} ${wall.getUTCDate()}`,
    time: `${h % 12 || 12}:${pad2(wall.getUTCMinutes())} ${h < 12 ? "AM" : "PM"}`,
    abbr: z.abbr,
  };
}

/** One instant in `tz`. */
export function describeInstant(t: number, tz: string): Described {
  return describeWith(t, zoneAt(t, tz));
}

/** Many instants in `tz`, ascending input, same order out. See the note at the top. */
export function describeAll(starts: readonly number[], tz: string): Described[] {
  const out: Described[] = [];
  let i = 0;
  while (i < starts.length) {
    const first = starts[i] as number;
    const z = zoneAt(first, tz);
    const day = Math.floor((first + z.offset) / 86_400);
    let j = i;
    while (
      j + 1 < starts.length &&
      Math.floor(((starts[j + 1] as number) + z.offset) / 86_400) === day
    )
      j++;
    const last = j === i ? z : zoneAt(starts[j] as number, tz);
    const same = last.offset === z.offset && last.abbr === z.abbr;
    for (let k = i; k <= j; k++) {
      const t = starts[k] as number;
      out.push(describeWith(t, same ? z : zoneAt(t, tz)));
    }
    i = j + 1;
  }
  return out;
}

/** True for a real calendar date written 'YYYY-MM-DD'. */
export function isDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCDate() === Number(m[3]);
}

/** 'YYYY-MM-DD' at UTC midnight, unix seconds. The caller passes a date isDate accepts. */
export function utcMidnight(date: string): number {
  return Date.parse(`${date}T00:00:00Z`) / 1000;
}

/** 'YYYY-MM-DD' as "January 7". The caller passes a date isDate accepts. */
export function monthDay(date: string): string {
  const d = new Date(utcMidnight(date) * 1000);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

/** An instant in full, for example "Monday, January 7, 2030, 8:00 AM EST" (P4). */
export function longWhen(t: number, tz: string): string {
  const d = describeInstant(t, tz);
  return `${d.day}, ${d.date.slice(0, 4)}, ${d.time} ${d.abbr}`;
}
