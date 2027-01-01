// Copyright 1822 LACROSSE LLC
// AC-6.2: property tests for the availability engine, at least 2,000 cases each. The seed is fixed
// so a CI failure reproduces; fast-check prints the seed and the shrunk counterexample on failure.
// fast-check 5 makes assert and sample async, so every call is awaited (an unawaited assert passes).
// Reproduce with FC_SEED=<seed> npx vitest run tests/property/availability.property.test.ts
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type AvailabilityInput,
  availability,
  type Interval,
  type Occurrence,
  type Override,
  type Rule,
} from "../../src/domain/availability.ts";
import { cellSpan, claimCells, claimInterval } from "../../src/domain/cells.ts";

const SEED = Number(process.env.FC_SEED ?? 20_270_101);
const RUNS = 2000;
const OPTIONS = { numRuns: RUNS, seed: SEED } as const;

const utc = (y: number, mo: number, d: number) => Date.UTC(y, mo - 1, d) / 1000;
const DAY = 86_400;

// Zones with DST, without DST, with :30 and :45 offsets, and a 30 minute DST change.
const ZONES = [
  "America/New_York",
  "America/Phoenix",
  "America/Los_Angeles",
  "Europe/London",
  "Asia/Kolkata",
  "Asia/Kathmandu",
  "Australia/Lord_Howe",
  "Pacific/Chatham",
] as const;
// Ordinary days and days just before changes (US spring and fall, EU spring, AU spring and fall).
const BASES = [
  utc(2027, 6, 15),
  utc(2027, 3, 13),
  utc(2027, 11, 6),
  utc(2027, 3, 27),
  utc(2027, 10, 2),
  utc(2027, 4, 3),
];

const wall = (fifths: number) =>
  `${String(Math.floor(fifths / 12)).padStart(2, "0")}:${String((fifths % 12) * 5).padStart(2, "0")}`;
const date = (day: number) => new Date(day * DAY * 1000).toISOString().slice(0, 10);

/** Two wall times on a 5 minute grid, 00:00 to 24:00, start before end. */
const anyTimes = fc
  .tuple(fc.integer({ min: 0, max: 288 }), fc.integer({ min: 0, max: 288 }))
  .filter(([a, b]) => a !== b)
  .map(([a, b]) => [wall(Math.min(a, b)), wall(Math.max(a, b))] as const);
/** A working day: starts 05:00-11:00, ends 14:00-24:00. Most rules look like this. */
const dayTimes = fc
  .tuple(fc.integer({ min: 60, max: 132 }), fc.integer({ min: 168, max: 288 }))
  .map(([a, b]) => [wall(a), wall(b)] as const);
const ruleTimes = fc.oneof({ weight: 3, arbitrary: dayTimes }, { weight: 1, arbitrary: anyTimes });

const grid = (t: number) => Math.ceil(t / 900) * 900;
/** A position in [0, 1) that the map step scales to the range, so events land where starts are. */
const frac = fc.integer({ min: 0, max: 9999 }).map((x) => x / 10_000);

/**
 * Scenarios in the given zones. Busy blocks and occurrences are placed inside the range of starts,
 * most rules are working-day windows (often every weekday), `now` is near the range, and three
 * quarters of the occurrences start at
 * one of 4 shared instants, so the same (session type, start) key often repeats.
 */
function scenarioFor(zones: readonly string[]) {
  return fc
    .record({
      base: fc.constantFrom(...BASES),
      orgTz: fc.constantFrom(...zones),
      ruleZones: fc.subarray([...zones], { minLength: 1, maxLength: 2 }),
      nowBeforeRangeMin: fc.integer({ min: -720, max: 2 * 1440 }),
      rangeStartOffsetMin: fc.integer({ min: -1440, max: 1440 }),
      rangeDays: fc.integer({ min: 0, max: 6 }),
      rules: fc.array(
        fc.record({
          everyDay: fc.boolean(),
          weekday: fc.integer({ min: 0, max: 6 }),
          times: ruleTimes,
          zone: fc.nat(),
          validFrom: fc.option(fc.integer({ min: -3, max: 8 }), { freq: 4 }),
          validTo: fc.option(fc.integer({ min: -3, max: 8 }), { freq: 4 }),
        }),
        { minLength: 1, maxLength: 6 },
      ),
      overrides: fc.array(
        fc.record({
          day: fc.integer({ min: -1, max: 7 }),
          times: anyTimes,
          kind: fc.constantFrom("open", "closed"),
        }),
        { maxLength: 5 },
      ),
      busy: fc.array(fc.record({ at: frac, lengthMin: fc.integer({ min: 0, max: 240 }) }), {
        maxLength: 25,
      }),
      occurrences: fc.array(
        fc.record({
          sessionTypeId: fc.constantFrom("st", "other"),
          shared: fc.option(fc.integer({ min: 0, max: 3 }), { freq: 4 }),
          at: frac,
          cells: fc.integer({ min: 1, max: 8 }),
          capacity: fc.integer({ min: 1, max: 4 }),
          liveSeats: fc.integer({ min: 0, max: 4 }),
          bufferBeforeMin: fc.integer({ min: 0, max: 6 }).map((x) => x * 5),
          bufferAfterMin: fc.integer({ min: 0, max: 6 }).map((x) => x * 5),
          // Stored cells, as if buffers changed after booking: extra quarter hours after the end.
          stored: fc.option(fc.integer({ min: 0, max: 4 }), { freq: 2 }),
        }),
        { maxLength: 8 },
      ),
      st: fc.record({
        minutes: fc.integer({ min: 1, max: 8 }).map((x) => x * 15),
        capacity: fc.integer({ min: 1, max: 5 }),
        bufferBeforeMin: fc.integer({ min: 0, max: 6 }).map((x) => x * 5),
        bufferAfterMin: fc.integer({ min: 0, max: 6 }).map((x) => x * 5),
        minNoticeHours: fc.integer({ min: 0, max: 24 }),
        maxDaysAhead: fc.integer({ min: 1, max: 8 }),
      }),
    })
    .map((s): AvailabilityInput => {
      const baseDay = s.base / DAY;
      const rangeStart = s.base + s.rangeStartOffsetMin * 60;
      const rangeEnd = rangeStart + s.rangeDays * DAY + DAY;
      const rangeLen = rangeEnd - rangeStart;
      const rules: Rule[] = s.rules.flatMap((r) =>
        (r.everyDay ? [0, 1, 2, 3, 4, 5, 6] : [r.weekday]).map((weekday) => ({
          weekday,
          startLocal: r.times[0],
          endLocal: r.times[1],
          tz: s.ruleZones[r.zone % s.ruleZones.length] as string,
          validFrom: r.validFrom === null ? null : date(baseDay + r.validFrom),
          validTo: r.validTo === null ? null : date(baseDay + r.validTo),
        })),
      );
      const overrides: Override[] = s.overrides.map((o) => ({
        localDate: date(baseDay + o.day),
        startLocal: o.times[0],
        endLocal: o.times[1],
        kind: o.kind,
      }));
      const busy: Interval[] = s.busy.map((b) => {
        const startAt = rangeStart - 7200 + Math.round((b.at * (rangeLen + 7200)) / 60) * 60;
        return { startAt, endAt: startAt + b.lengthMin * 60 };
      });
      const firstCell = grid(rangeStart);
      const occurrences: Occurrence[] = s.occurrences.map((o) => {
        const startAt =
          o.shared === null
            ? firstCell + Math.floor((o.at * rangeLen) / 900) * 900
            : firstCell + (9 + 5 * o.shared) * 3600;
        const endAt = startAt + o.cells * 900;
        return {
          sessionTypeId: o.sessionTypeId,
          startAt,
          endAt,
          capacity: o.capacity,
          liveSeats: o.liveSeats,
          bufferBeforeMin: o.bufferBeforeMin,
          bufferAfterMin: o.bufferAfterMin,
          ...(o.stored === null
            ? {}
            : { claimedCells: claimCells({ startAt, endAt: endAt + o.stored * 900 }) }),
        };
      });
      return {
        rules,
        overrides,
        busy,
        occurrences,
        sessionType: { id: "st", ...s.st },
        rangeStart,
        rangeEnd,
        now: rangeStart - s.nowBeforeRangeMin * 60,
        orgTz: s.orgTz,
      };
    });
}

const scenario = scenarioFor(ZONES);

// Zones whose offset never changes, so a brute force model needs no Intl: seconds east of UTC.
const FIXED: Record<string, number> = {
  UTC: 0,
  "Asia/Kolkata": 19_800,
  "America/Phoenix": -25_200,
};
const fixedScenario = scenarioFor(Object.keys(FIXED));

/** Cells an occurrence holds: its stored cells if given, else its claim interval's. */
function heldCells(o: Occurrence): number[] {
  if (o.claimedCells !== undefined) return o.claimedCells.map((c) => Math.floor(c / 900) * 900);
  return claimCells(claimInterval(o.startAt, o.endAt, o.bufferBeforeMin, o.bufferAfterMin));
}

/**
 * Reference model for fixed-offset zones, written independently of the engine: test every
 * 15 minute start one by one. A start is offered when every 5 minute block of the session is open
 * (a rule or an open override covers it and no closed override does), notice, horizon and range
 * hold, its claim interval misses every busy block, and its cells miss every other live
 * occurrence's cells. Then occurrence rows of this type are applied (8.1 step 7).
 */
function reference(i: AvailabilityInput): { startAt: number; seatsLeft: number }[] {
  const st = i.sessionType;
  const secs = (hhmm: string) => Number(hhmm.slice(0, 2)) * 3600 + Number(hhmm.slice(3)) * 60;
  const dayNum = (d: string) => Date.parse(`${d}T00:00:00Z`) / (DAY * 1000);
  const local = (x: number, tz: string) => {
    const l = x + (FIXED[tz] as number);
    const day = Math.floor(l / DAY);
    return { day, w: l - day * DAY };
  };
  const covers = (o: { startLocal: string; endLocal: string }, w: number) =>
    secs(o.startLocal) <= w && w < secs(o.endLocal);
  const memo = new Map<number, boolean>();
  const open = (x: number): boolean => {
    let v = memo.get(x);
    if (v === undefined) {
      const org = local(x, i.orgTz);
      const today = i.overrides.filter((o) => dayNum(o.localDate) === org.day && covers(o, org.w));
      v =
        !today.some((o) => o.kind === "closed") &&
        (today.some((o) => o.kind === "open") ||
          i.rules.some((r) => {
            const { day, w } = local(x, r.tz);
            return (
              (((day + 4) % 7) + 7) % 7 === r.weekday &&
              (r.validFrom === null || day >= dayNum(r.validFrom)) &&
              (r.validTo === null || day <= dayNum(r.validTo)) &&
              covers(r, w)
            );
          }));
      memo.set(x, v);
    }
    return v;
  };
  const lo = Math.max(i.rangeStart, i.now + st.minNoticeHours * 3600);
  const hi = Math.min(i.rangeEnd - 1, i.now + st.maxDaysAhead * DAY);
  const out = new Map<number, number>();
  for (let t = grid(lo); t <= hi; t += 900) {
    let ok = true;
    for (let x = t; ok && x < t + st.minutes * 60; x += 300) ok = open(x);
    if (!ok) continue;
    const claim = claimInterval(t, t + st.minutes * 60, st.bufferBeforeMin, st.bufferAfterMin);
    if (i.busy.some((b) => overlaps(claim, b))) continue;
    const mine = new Set(claimCells(claim));
    const clash = i.occurrences.some(
      (o) =>
        o.liveSeats > 0 &&
        !(o.sessionTypeId === st.id && o.startAt === t) &&
        heldCells(o).some((c) => mine.has(c)),
    );
    if (!clash) out.set(t, st.capacity);
  }
  const rows = new Map<number, { seats: number; live: boolean }>();
  for (const o of i.occurrences) {
    if (o.sessionTypeId !== st.id) continue;
    const had = rows.get(o.startAt);
    const seats = o.capacity - o.liveSeats;
    rows.set(o.startAt, {
      seats: had ? Math.min(had.seats, seats) : seats,
      live: (had?.live ?? false) || o.liveSeats > 0,
    });
  }
  for (const [t, { seats, live }] of rows) {
    if (seats <= 0) out.delete(t);
    else if (t >= lo && t <= hi && (live || out.has(t))) out.set(t, seats);
  }
  return [...out]
    .sort((a, b) => a[0] - b[0])
    .map(([startAt, seatsLeft]) => ({ startAt, seatsLeft }));
}

const overlaps = (a: Interval, b: Interval) =>
  a.startAt < a.endAt && b.startAt < b.endAt && a.startAt < b.endAt && b.startAt < a.endAt;

/** Step 7 rows are returned despite busy intervals (their own calendar event is one). */
const isLiveRow = (i: AvailabilityInput, startAt: number) =>
  i.occurrences.some(
    (o) => o.sessionTypeId === i.sessionType.id && o.startAt === startAt && o.liveSeats > 0,
  );

/** Deterministic Fisher-Yates driven by a 32 bit seed (mulberry32). */
function shuffle<T>(list: readonly T[], seed: number): T[] {
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const out = [...list];
  for (let k = out.length - 1; k > 0; k--) {
    const j = Math.floor(rand() * (k + 1));
    [out[k], out[j]] = [out[j] as T, out[k] as T];
  }
  return out;
}

describe(`AC-6.2 availability properties (${RUNS} cases each, seed ${SEED})`, () => {
  it("no returned start's claim interval overlaps a busy block or another live occurrence's cells", async () => {
    await fc.assert(
      fc.property(scenario, (i) => {
        const st = i.sessionType;
        for (const s of availability(i)) {
          if (isLiveRow(i, s.startAt)) continue;
          const claim = claimInterval(
            s.startAt,
            s.startAt + st.minutes * 60,
            st.bufferBeforeMin,
            st.bufferAfterMin,
          );
          const hitBusy = i.busy.find((b) => overlaps(claim, b));
          expect(hitBusy, `start ${s.startAt} overlaps busy`).toBeUndefined();
          const mine = cellSpan(claim);
          const hitCell = i.occurrences.find(
            (o) =>
              o.liveSeats > 0 &&
              !(o.sessionTypeId === st.id && o.startAt === s.startAt) &&
              heldCells(o).some((c) => c >= mine.first && c < mine.end),
          );
          expect(hitCell, `start ${s.startAt} overlaps a live occurrence's cells`).toBeUndefined();
        }
      }),
      OPTIONS,
    );
  }, 120_000);

  it("no returned start violates notice, horizon or range", async () => {
    await fc.assert(
      fc.property(scenario, (i) => {
        const st = i.sessionType;
        for (const s of availability(i)) {
          expect(s.startAt).toBeGreaterThanOrEqual(i.now + st.minNoticeHours * 3600);
          expect(s.startAt).toBeLessThanOrEqual(i.now + st.maxDaysAhead * DAY);
          expect(s.startAt).toBeGreaterThanOrEqual(i.rangeStart);
          expect(s.startAt).toBeLessThan(i.rangeEnd);
        }
      }),
      OPTIONS,
    );
  }, 120_000);

  it("output is sorted, unique, on the 15 minute grid, and every start has a seat", async () => {
    await fc.assert(
      fc.property(scenario, (i) => {
        const out = availability(i);
        for (let k = 0; k < out.length; k++) {
          const s = out[k] as (typeof out)[number];
          if (k > 0)
            expect(s.startAt).toBeGreaterThan((out[k - 1] as (typeof out)[number]).startAt);
          expect(s.startAt % 900).toBe(0);
          expect(s.seatsLeft).toBeGreaterThan(0);
        }
      }),
      OPTIONS,
    );
  }, 120_000);

  it("results are identical for any order of inputs", async () => {
    await fc.assert(
      fc.property(scenario, fc.integer(), (i, seed) => {
        const shuffled: AvailabilityInput = {
          ...i,
          rules: shuffle(i.rules, seed),
          overrides: shuffle(i.overrides, seed + 1),
          busy: shuffle(i.busy, seed + 2),
          occurrences: shuffle(i.occurrences, seed + 3),
        };
        expect(availability(shuffled)).toEqual(availability(i));
      }),
      OPTIONS,
    );
  }, 120_000);

  it("completeness: in fixed-offset zones the output equals a brute force reference model", async () => {
    await fc.assert(
      fc.property(fixedScenario, (i) => {
        expect(availability(i)).toEqual(reference(i));
      }),
      OPTIONS,
    );
  }, 120_000);

  it("the generators reach non-trivial cases (guards against a vacuous pass)", async ({
    annotate,
  }) => {
    const stats = async (arb: typeof scenario) => {
      const sizes = (await fc.sample(arb, { numRuns: RUNS, seed: SEED })).map(
        (i) => availability(i).length,
      );
      const empty = sizes.filter((n) => n === 0).length / sizes.length;
      const mean = sizes.reduce((a, b) => a + b, 0) / sizes.length;
      return { empty, mean, max: Math.max(...sizes) };
    };
    const all = await stats(scenario);
    const fixed = await stats(fixedScenario);
    const dupes = (await fc.sample(scenario, { numRuns: RUNS, seed: SEED })).filter((i) => {
      const keys = i.occurrences.map((o) => `${o.sessionTypeId}@${o.startAt}`);
      return new Set(keys).size < keys.length;
    }).length;
    await annotate(
      `all zones: ${(all.empty * 100).toFixed(1)}% empty, mean ${all.mean.toFixed(1)} starts, max ${all.max}; ` +
        `fixed zones: ${(fixed.empty * 100).toFixed(1)}% empty, mean ${fixed.mean.toFixed(1)}, max ${fixed.max}; ` +
        `cases with a repeated occurrence key: ${((dupes / RUNS) * 100).toFixed(1)}%`,
    );
    for (const s of [all, fixed]) {
      expect(s.empty).toBeLessThan(0.35);
      expect(s.mean).toBeGreaterThan(30);
    }
    expect(dupes / RUNS).toBeGreaterThan(0.25);
  }, 120_000);
});
