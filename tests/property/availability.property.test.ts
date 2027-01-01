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
import { cellSpan, claimInterval } from "../../src/domain/cells.ts";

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
const times = fc
  .tuple(fc.integer({ min: 0, max: 288 }), fc.integer({ min: 0, max: 288 }))
  .filter(([a, b]) => a !== b)
  .map(([a, b]) => [wall(Math.min(a, b)), wall(Math.max(a, b))] as const);

const scenario = fc
  .record({
    base: fc.constantFrom(...BASES),
    orgTz: fc.constantFrom(...ZONES),
    ruleZones: fc.subarray([...ZONES], { minLength: 1, maxLength: 2 }),
    nowOffsetMin: fc.integer({ min: -2 * 1440, max: 2 * 1440 }),
    rangeStartOffsetMin: fc.integer({ min: -1440, max: 1440 }),
    rangeDays: fc.integer({ min: 0, max: 6 }),
    rules: fc.array(
      fc.record({
        weekday: fc.integer({ min: 0, max: 6 }),
        times,
        zone: fc.nat(),
        validFrom: fc.option(fc.integer({ min: -3, max: 8 })),
        validTo: fc.option(fc.integer({ min: -3, max: 8 })),
      }),
      { maxLength: 8 },
    ),
    overrides: fc.array(
      fc.record({
        day: fc.integer({ min: -1, max: 7 }),
        times,
        kind: fc.constantFrom("open", "closed"),
      }),
      { maxLength: 4 },
    ),
    busy: fc.array(
      fc.record({
        startMin: fc.integer({ min: -1440, max: 8 * 1440 }),
        lengthMin: fc.integer({ min: 0, max: 300 }),
      }),
      { maxLength: 30 },
    ),
    occurrences: fc.array(
      fc.record({
        sessionTypeId: fc.constantFrom("st", "other", "third"),
        cell: fc.integer({ min: -96, max: 8 * 96 }),
        cells: fc.integer({ min: 1, max: 16 }),
        capacity: fc.integer({ min: 1, max: 4 }),
        liveSeats: fc.integer({ min: 0, max: 4 }),
        bufferBeforeMin: fc.integer({ min: 0, max: 6 }).map((x) => x * 5),
        bufferAfterMin: fc.integer({ min: 0, max: 6 }).map((x) => x * 5),
      }),
      { maxLength: 6 },
    ),
    st: fc.record({
      minutes: fc.integer({ min: 1, max: 16 }).map((x) => x * 15),
      capacity: fc.integer({ min: 1, max: 5 }),
      bufferBeforeMin: fc.integer({ min: 0, max: 12 }).map((x) => x * 5),
      bufferAfterMin: fc.integer({ min: 0, max: 12 }).map((x) => x * 5),
      minNoticeHours: fc.integer({ min: 0, max: 48 }),
      maxDaysAhead: fc.integer({ min: 1, max: 8 }),
    }),
  })
  .map((s): AvailabilityInput => {
    const baseDay = s.base / DAY;
    const rules: Rule[] = s.rules.map((r) => ({
      weekday: r.weekday,
      startLocal: r.times[0],
      endLocal: r.times[1],
      tz: s.ruleZones[r.zone % s.ruleZones.length] as string,
      validFrom: r.validFrom === null ? null : date(baseDay + r.validFrom),
      validTo: r.validTo === null ? null : date(baseDay + r.validTo),
    }));
    const overrides: Override[] = s.overrides.map((o) => ({
      localDate: date(baseDay + o.day),
      startLocal: o.times[0],
      endLocal: o.times[1],
      kind: o.kind,
    }));
    const busy: Interval[] = s.busy.map((b) => ({
      startAt: s.base + b.startMin * 60,
      endAt: s.base + (b.startMin + b.lengthMin) * 60,
    }));
    const occurrences: Occurrence[] = s.occurrences.map((o) => ({
      sessionTypeId: o.sessionTypeId,
      startAt: s.base + o.cell * 900,
      endAt: s.base + (o.cell + o.cells) * 900,
      capacity: o.capacity,
      liveSeats: o.liveSeats,
      bufferBeforeMin: o.bufferBeforeMin,
      bufferAfterMin: o.bufferAfterMin,
    }));
    const rangeStart = s.base + s.rangeStartOffsetMin * 60;
    return {
      rules,
      overrides,
      busy,
      occurrences,
      sessionType: { id: "st", ...s.st },
      rangeStart,
      rangeEnd: rangeStart + s.rangeDays * DAY + DAY,
      now: s.base + s.nowOffsetMin * 60,
      orgTz: s.orgTz,
    };
  });

/** Half-open overlap. An empty interval holds no instant, so it overlaps nothing. */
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
          for (const b of i.busy) expect(overlaps(claim, b)).toBe(false);
          const mine = cellSpan(claim);
          for (const o of i.occurrences) {
            if (o.liveSeats <= 0 || (o.sessionTypeId === st.id && o.startAt === s.startAt))
              continue;
            const theirs = cellSpan(
              claimInterval(o.startAt, o.endAt, o.bufferBeforeMin, o.bufferAfterMin),
            );
            expect(mine.first < theirs.end && theirs.first < mine.end).toBe(false);
          }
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

  it("the generator reaches non-trivial cases (guards against a vacuous pass)", async () => {
    const samples = await fc.sample(scenario, { numRuns: 500, seed: SEED });
    const sizes = samples.map((i) => availability(i).length);
    expect(sizes.filter((n) => n > 0).length).toBeGreaterThan(100);
    expect(Math.max(...sizes)).toBeGreaterThan(50);
  });
});
