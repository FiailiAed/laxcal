// Copyright 1822 LACROSSE LLC
// Availability engine (PLAN 8.1, WP6). Pure: no database, no network, no clock. `now` is an input.
// The only import is the shared cell helper, so the rule in AC-6.1 holds and is tested.
//
// Definitions this module relies on (each has a fixed test in
// tests/unit/node/availability.test.ts):
//
// Instants are unix seconds (UTC). Every interval is half-open, [startAt, endAt): intervals that
// only touch do not overlap, and an empty interval (startAt >= endAt) holds no instant and overlaps
// nothing.
//
// Zones (DM1, D26). A weekly rule is wall time in its own `tz`. An override is wall time in the
// organization's `tz` (D26), even when a rule uses another zone. Every window is converted to UTC
// in its own zone first; overrides are then applied to the UTC intervals, so mixed zones are exact.
// `validFrom` and `validTo` are local dates in the rule's `tz`, both inclusive.
//
// Window edges and DST (8.1 step 3). An edge is a wall time on a local date, 'HH:MM', 00:00 to
// 24:00 (24:00 is the end of that day).
// - An edge that does not exist (spring forward gap) maps to the instant of the change, the first
//   instant that exists after it. A window 01:00-04:00 on the New York spring day is therefore
//   01:00 EST to 04:00 EDT: two real hours. A window wholly inside the gap is empty.
// - An edge that occurs twice (fall back) maps to its first occurrence. A window 01:00-04:00 on the
//   New York fall day is 01:00 EDT to 04:00 EST: four real hours, so a session may run across the
//   repeated hour.
//
// Grid starts (8.1 step 4). A candidate start is an instant that is a multiple of 900 seconds.
// Every
// zone in use today has a UTC offset that is a whole number of quarter hours (including +05:30,
// +05:45, +12:45 and Lord Howe's 30 minute DST), so this grid is exactly the local quarter hours
// :00 :15 :30 :45 in every zone, and it is the same grid the 15 minute claim cells use (8.2). A
// start needs start + minutes <= the end of the window that holds it (buffers may fall outside the
// window; they only must not conflict). A start whose wall time does not exist cannot occur (no
// instant has it). A start whose wall time occurs twice is kept only at its first occurrence: a
// grid start inside the repeated stretch of a fall back, in the zone of a window that holds it, is
// dropped (New York fall day: 01:00-01:45 EDT are offered, 01:00-01:45 EST are not).
//
// Overrides (8.1 step 2). Open overrides add time and closed overrides remove it. Where an open and
// a closed override overlap, closed wins: the engine never offers time the trainer closed.
//
// Notice and horizon (8.1 step 5). A start is dropped when start < now + minNoticeHours * 3600 or
// start > now + maxDaysAhead * 86400. Both bounds are inclusive: a start exactly at either is kept.
// Only starts in [rangeStart, rangeEnd) are returned.
//
// Conflicts (8.1 step 6). The claim interval is [start - bufferBefore, start + minutes +
// bufferAfter). A fresh start is dropped when its claim interval overlaps any busy interval, or
// when a 15 minute cell it covers (cells.ts, the cells 8.2 writes) is covered by a live occurrence
// (liveSeats > 0) with a different (session type, start). An occurrence's cells are its stored
// `claimedCells` when the input carries them, otherwise the cells of its claim interval.
//
// Existing occurrences (8.1 step 7). A live occurrence of this session type with
// seatsLeft = capacity - liveSeats > 0 is returned even when no rule covers it and even when a busy
// interval overlaps it (its own calendar event is a busy interval), but notice, horizon and range
// still apply. An occurrence of this session type with no seats left removes its start. When a
// fresh start already has an occurrence row, the row's seatsLeft is used. Other fresh starts have
// seatsLeft = the session type's capacity.
import { CELL_SECONDS, cellSpan, claimInterval, type Interval } from "./cells.ts";

export type { Interval } from "./cells.ts";

/** A weekly rule: `weekday` 0 = Sunday ... 6 = Saturday; times 'HH:MM' wall time in `tz`. */
export type Rule = {
  weekday: number;
  startLocal: string;
  endLocal: string;
  tz: string;
  validFrom: string | null;
  validTo: string | null;
};

/** A one-day change. `localDate` 'YYYY-MM-DD' and the times are wall time in the org's tz (D26). */
export type Override = {
  localDate: string;
  startLocal: string;
  endLocal: string;
  kind: "open" | "closed";
};

/** An occurrence of any of the trainer's session types, with its live seat count (DM5). */
export type Occurrence = {
  sessionTypeId: string;
  startAt: number;
  endAt: number;
  capacity: number;
  liveSeats: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  /**
   * The cell starts this occurrence holds in `slot_claims`, when known (unix seconds, multiples of
   * 900). When present they are used as is, instead of cells computed from the buffers above, so a
   * session type whose buffers changed after booking still blocks exactly what was stored.
   */
  claimedCells?: readonly number[];
};

export type SessionType = {
  id: string;
  minutes: number;
  capacity: number;
  bufferBeforeMin: number;
  bufferAfterMin: number;
  minNoticeHours: number;
  maxDaysAhead: number;
};

export type AvailabilityInput = {
  rules: readonly Rule[];
  overrides: readonly Override[];
  /** Busy intervals from calendars that check conflicts, unix seconds. */
  busy: readonly Interval[];
  occurrences: readonly Occurrence[];
  sessionType: SessionType;
  rangeStart: number;
  rangeEnd: number;
  now: number;
  orgTz: string;
};

export type Slot = { startAt: number; seatsLeft: number };

const DAY = 86_400;
/**
 * Longest span of starts one call expands. DAYS_AHEAD allows at most 365, so this never cuts a
 * valid request.
 */
export const MAX_SPAN_DAYS = 400;

/** 'HH:MM' (00:00 to 24:00) to seconds after local midnight, or null. */
function wallSeconds(s: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (min > 59 || h > 24 || (h === 24 && min !== 0)) return null;
  return h * 3600 + min * 60;
}

/**
 * 'YYYY-MM-DD' to days since 1970-01-01, or null. A date that does not exist (2027-02-30) is
 * refused rather than rolled over, so the rule or override that carries it is skipped.
 */
function dayNumber(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const ms = Date.UTC(y, mo - 1, d);
  const back = new Date(ms);
  return back.getUTCFullYear() === y && back.getUTCMonth() === mo - 1 && back.getUTCDate() === d
    ? ms / 86_400_000
    : null;
}

/** 0 = Sunday. Day 0 (1970-01-01) was a Thursday. */
function weekdayOf(day: number): number {
  return (((day + 4) % 7) + 7) % 7;
}

type Zone = {
  /**
   * UTC instant of wall time `w` (seconds after midnight) on local day `day`, per the rules above.
   */
  toUtc(day: number, w: number): number;
  /** Local day number of instant `t`. */
  localDay(t: number): number;
  /** Fall back stretches in the span: instants whose wall time occurred once already. */
  repeats: Interval[];
};

/**
 * Formatters by zone name. Building an `Intl.DateTimeFormat` costs about 1 ms, far more than the
 * rest of a call, so formatters are kept for the life of the isolate. A formatter is a pure
 * function of its zone name and holds no request data, so this does not change any result. The map
 * is emptied when it passes FORMATTERS_MAX names (zones come from validated rows; there are about
 * 600 IANA names). `null` marks a name Intl does not know.
 */
const formatters = new Map<string, Intl.DateTimeFormat | null>();
const FORMATTERS_MAX = 64;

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
      });
    } catch {
      fmt = null;
    }
    if (formatters.size >= FORMATTERS_MAX) formatters.clear();
    formatters.set(tz, fmt);
  }
  return fmt;
}

/**
 * UTC offsets already read from Intl, by zone name and instant. Like the formatters, an entry is a
 * pure function of its key and holds no request data, so keeping it for the life of the isolate
 * does not change any result; it only saves later calls the Intl work. Sample instants sit on a
 * fixed UTC day grid and the binary searches between them are deterministic, so calls with a
 * different `now` reuse the same entries. Emptied when it passes OFFSETS_MAX entries.
 */
const offsetMemo = new Map<string, Map<number, number>>();
let offsetCount = 0;
const OFFSETS_MAX = 20_000;

/**
 * One zone over the UTC span [from, to]. `Intl` is asked once per 24 hours of the span (on the UTC
 * day grid), plus about 17 times to find each offset change by binary search, and each answer is
 * memoized; every other lookup is arithmetic, so no candidate ever calls `Intl`. Lookups are exact
 * inside [from, to], which the caller makes wide enough for every instant it asks about. No zone
 * changes its offset twice within 24 hours. Returns null for a zone Intl does not know.
 */
function makeZone(tz: string, from: number, to: number): Zone | null {
  const fmt = formatterFor(tz);
  if (fmt === null) return null;
  if (offsetCount > OFFSETS_MAX) {
    offsetMemo.clear();
    offsetCount = 0;
  }
  let memo = offsetMemo.get(tz);
  if (memo === undefined) {
    memo = new Map();
    offsetMemo.set(tz, memo);
  }
  const known = memo;
  /** UTC offset in seconds at instant t, from Intl (memoized). */
  const ask = (t: number): number => {
    let o = known.get(t);
    if (o === undefined) {
      const p = { year: 0, month: 1, day: 1, hour: 0, minute: 0, second: 0 };
      for (const part of fmt.formatToParts(t * 1000)) {
        if (part.type in p) p[part.type as keyof typeof p] = Number(part.value);
      }
      o = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000 - t;
      known.set(t, o);
      offsetCount++;
    }
    return o;
  };

  const start = Math.floor(from / DAY) * DAY;
  const base = ask(start);
  const changes: { at: number; before: number; after: number }[] = [];
  for (let prevT = start, prevO = base; prevT < to; ) {
    const t = prevT + DAY;
    const o = ask(t);
    if (o !== prevO) {
      let lo = prevT;
      let hi = t;
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (ask(mid) === prevO) lo = mid;
        else hi = mid;
      }
      changes.push({ at: hi, before: prevO, after: o });
    }
    prevT = t;
    prevO = o;
  }
  const offsetAt = (t: number): number => {
    let o = base;
    for (const c of changes) {
      if (t < c.at) break;
      o = c.after;
    }
    return o;
  };
  const offsets = [...new Set([base, ...changes.map((c) => c.after)])];

  return {
    repeats: changes
      .filter((c) => c.after < c.before)
      .map((c) => ({ startAt: c.at, endAt: c.at + (c.before - c.after) })),
    localDay: (t) => Math.floor((t + offsetAt(t)) / DAY),
    toUtc(d, w) {
      const naive = d * DAY + w;
      // Every instant whose wall time is `naive`; when there are two, the first.
      let first = Number.POSITIVE_INFINITY;
      for (const o of offsets) {
        if (offsetAt(naive - o) === o) first = Math.min(first, naive - o);
      }
      if (first !== Number.POSITIVE_INFINITY) return first;
      // No instant has this wall time: it is in a spring gap. Use the instant of that change.
      const gap = changes.find((c) => naive - c.before >= c.at && naive - c.after < c.at);
      return gap === undefined ? naive - base : gap.at;
    },
  };
}

/** Sorted, disjoint, non-empty. Touching intervals are merged. */
function union(list: readonly Interval[]): Interval[] {
  const sorted = list
    .filter((i) => i.endAt > i.startAt)
    .map((i) => ({ startAt: i.startAt, endAt: i.endAt }))
    .sort((a, b) => a.startAt - b.startAt || a.endAt - b.endAt);
  const out: Interval[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i.startAt <= last.endAt) last.endAt = Math.max(last.endAt, i.endAt);
    else out.push(i);
  }
  return out;
}

/** a minus b; both sorted and disjoint (from union). */
function subtract(a: Interval[], b: Interval[]): Interval[] {
  const out: Interval[] = [];
  let j = 0;
  for (const i of a) {
    let start = i.startAt;
    while (j < b.length && (b[j] as Interval).endAt <= start) j++;
    let k = j;
    while (k < b.length && (b[k] as Interval).startAt < i.endAt) {
      const cut = b[k] as Interval;
      if (cut.startAt > start) out.push({ startAt: start, endAt: cut.startAt });
      start = Math.max(start, cut.endAt);
      k++;
    }
    if (start < i.endAt) out.push({ startAt: start, endAt: i.endAt });
  }
  return out;
}

/** Whether `x` overlaps any interval of `sorted` (sorted, disjoint). Binary search. */
function overlapsAny(sorted: Interval[], x: Interval): boolean {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((sorted[mid] as Interval).endAt <= x.startAt) lo = mid + 1;
    else hi = mid;
  }
  const hit = sorted[lo];
  return hit !== undefined && hit.startAt < x.endAt;
}

const occurrenceKey = (sessionTypeId: string, startAt: number) =>
  `${sessionTypeId}\u0000${startAt}`;

/** PLAN 8.1. Bookable starts for one session type, ascending and unique. */
export function availability(input: AvailabilityInput): Slot[] {
  const { sessionType: st, now, rangeStart, rangeEnd } = input;
  const numbers = [
    now,
    rangeStart,
    rangeEnd,
    st.minutes,
    st.capacity,
    st.bufferBeforeMin,
    st.bufferAfterMin,
    st.minNoticeHours,
    st.maxDaysAhead,
  ];
  if (!numbers.every(Number.isFinite)) return [];
  const minutes = st.minutes * 60;
  // Starts are returned only in [earliest, endBefore).
  const earliest = Math.max(rangeStart, now + st.minNoticeHours * 3600);
  const endBefore = Math.min(
    rangeEnd,
    now + st.maxDaysAhead * DAY + 1,
    earliest + MAX_SPAN_DAYS * DAY,
  );
  if (!(endBefore > earliest) || !(minutes > 0)) return [];

  // Every instant the zones are asked about lies within 3 days of the starts' range.
  const spanFrom = earliest - 3 * DAY;
  const spanTo = endBefore + minutes + 3 * DAY;
  const org = makeZone(input.orgTz, spanFrom, spanTo);
  if (org === null) return []; // closed overrides cannot be applied: offer nothing
  const zones = new Map<string, Zone | null>([[input.orgTz, org]]);
  const zoneFor = (tz: string): Zone | null => {
    if (!zones.has(tz)) zones.set(tz, makeZone(tz, spanFrom, spanTo));
    return zones.get(tz) ?? null;
  };
  // Local days to expand in a zone: every day that can hold a start in range, plus the days a
  // session starting at the end of the range runs into (so windows that meet at midnight merge).
  const spans = new Map<Zone, [number, number]>();
  const daySpan = (z: Zone): [number, number] => {
    let span = spans.get(z);
    if (span === undefined) {
      span = [z.localDay(earliest) - 1, z.localDay(endBefore + minutes) + 1];
      spans.set(z, span);
    }
    return span;
  };

  // Steps 1 and 3: rules to UTC windows, each remembering its zone.
  const opens: { w: Interval; zone: Zone }[] = [];
  for (const r of input.rules) {
    const zone = zoneFor(r.tz);
    const s = wallSeconds(r.startLocal);
    const e = wallSeconds(r.endLocal);
    const from = r.validFrom === null ? Number.NEGATIVE_INFINITY : dayNumber(r.validFrom);
    const to = r.validTo === null ? Number.POSITIVE_INFINITY : dayNumber(r.validTo);
    if (zone === null || s === null || e === null || s >= e || from === null || to === null)
      continue;
    const [d0, d1] = daySpan(zone);
    const first = Math.max(d0, from);
    const last = Math.min(d1, to);
    for (let d = first + ((r.weekday - weekdayOf(first) + 7) % 7); d <= last; d += 7) {
      opens.push({ w: { startAt: zone.toUtc(d, s), endAt: zone.toUtc(d, e) }, zone });
    }
  }

  // Step 2 (D26): overrides are wall time in the organization's zone.
  const closed: Interval[] = [];
  const [o0, o1] = daySpan(org);
  for (const o of input.overrides) {
    const d = dayNumber(o.localDate);
    const s = wallSeconds(o.startLocal);
    const e = wallSeconds(o.endLocal);
    if (d === null || s === null || e === null || s >= e || d < o0 || d > o1) continue;
    const w = { startAt: org.toUtc(d, s), endAt: org.toUtc(d, e) };
    if (o.kind === "closed") closed.push(w);
    else if (o.kind === "open") opens.push({ w, zone: org });
  }
  const windows = subtract(union(opens.map((o) => o.w)), union(closed));

  // Fall back: grid starts at the second occurrence of a wall time, in the zone of a window that
  // holds them, are not offered.
  const secondTimes: Interval[] = [];
  for (const { w, zone } of opens) {
    for (const r of zone.repeats) {
      const startAt = Math.max(w.startAt, r.startAt);
      const endAt = Math.min(w.endAt, r.endAt);
      if (startAt < endAt) secondTimes.push({ startAt, endAt });
    }
  }
  const skip = union(secondTimes);

  // Step 6 inputs.
  const busy = union(input.busy);
  const owner = new Map<number, string>(); // cell start -> occurrence key, "*" when several
  for (const o of input.occurrences) {
    if (!(o.liveSeats > 0)) continue;
    const key = occurrenceKey(o.sessionTypeId, o.startAt);
    const take = (c: number) => {
      const had = owner.get(c);
      owner.set(c, had === undefined || had === key ? key : "*");
    };
    if (o.claimedCells !== undefined) {
      // Stored cells; an off-grid value is floored to the cell that holds it.
      for (const c of o.claimedCells) take(Math.floor(c / CELL_SECONDS) * CELL_SECONDS);
    } else {
      const span = cellSpan(claimInterval(o.startAt, o.endAt, o.bufferBeforeMin, o.bufferAfterMin));
      for (let c = span.first; c < span.end; c += CELL_SECONDS) take(c);
    }
  }

  // Steps 4 to 6: fresh starts.
  const out = new Map<number, number>();
  const grid = (t: number) => Math.ceil(t / CELL_SECONDS) * CELL_SECONDS;
  for (const w of windows) {
    for (
      let t = Math.max(grid(w.startAt), grid(earliest));
      t + minutes <= w.endAt && t < endBefore;
      t += CELL_SECONDS
    ) {
      const at = { startAt: t, endAt: t + 1 };
      if (overlapsAny(skip, at)) continue;
      const claim = claimInterval(t, t + minutes, st.bufferBeforeMin, st.bufferAfterMin);
      if (overlapsAny(busy, claim)) continue;
      const key = occurrenceKey(st.id, t);
      const { first, end } = cellSpan(claim);
      let taken = false;
      for (let c = first; c < end && !taken; c += CELL_SECONDS) {
        const who = owner.get(c);
        taken = who !== undefined && who !== key;
      }
      if (!taken) out.set(t, st.capacity);
    }
  }

  // Step 7: occurrence rows of this session type. Duplicate rows (impossible under the UNIQUE key)
  // take the fewest seats, so the result does not depend on input order. A live row's start is
  // returned as is, even if it is off the 15 minute grid (rows are written from grid starts).
  const rows = new Map<number, { seatsLeft: number; live: boolean }>();
  for (const o of input.occurrences) {
    if (o.sessionTypeId !== st.id) continue;
    const seatsLeft = o.capacity - o.liveSeats;
    const live = o.liveSeats > 0;
    const had = rows.get(o.startAt);
    rows.set(
      o.startAt,
      had === undefined
        ? { seatsLeft, live }
        : { seatsLeft: Math.min(had.seatsLeft, seatsLeft), live: had.live || live },
    );
  }
  for (const [startAt, { seatsLeft, live }] of rows) {
    if (!(seatsLeft > 0)) out.delete(startAt);
    else if (startAt >= earliest && startAt < endBefore && (live || out.has(startAt))) {
      out.set(startAt, seatsLeft);
    }
  }

  return [...out]
    .sort((a, b) => a[0] - b[0])
    .map(([startAt, seatsLeft]) => ({ startAt, seatsLeft }));
}
