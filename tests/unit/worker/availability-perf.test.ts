// Copyright 1822 LACROSSE LLC
// AC-6.4: 14 days for one trainer with 200 busy blocks computes in under 10 ms in the Workers test
// runtime (workerd, via @cloudflare/vitest-plugin). C3 gives availability 10 ms of the 100 ms budget.
// The fixture is harsher than the AC: 50 weekly rules (the D28 maximum) in two zones, overrides,
// 20 live occurrences, buffers, and a range across the US spring forward change.
// workerd's clock has 1 ms resolution, so each run is timed on its own (median and worst) and a batch
// is timed together (mean). The gate is the median and the mean. The worst single run is reported
// in the annotation but not gated: on a shared CI runner one run can be stretched by a GC pause or
// the scheduler, which is not the engine's cost.
import { expect, it } from "vitest";
import {
  type AvailabilityInput,
  availability,
  type Interval,
  type Occurrence,
  type Rule,
} from "../../../src/domain/availability.ts";

const utc = (y: number, mo: number, d: number, h = 0) => Date.UTC(y, mo - 1, d, h) / 1000;

function fixture(): AvailabilityInput {
  let seed = 42;
  const rand = (n: number) => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return seed % n;
  };
  // 7 weekdays x 7 windows = 49 rules, plus one in another zone: 50.
  const rules: Rule[] = [];
  for (let weekday = 0; weekday < 7; weekday++) {
    for (let k = 0; k < 7; k++) {
      const h = 6 + 2 * k;
      rules.push({
        weekday,
        startLocal: `${String(h).padStart(2, "0")}:00`,
        endLocal: `${String(h + 2).padStart(2, "0")}:00`,
        tz: "America/New_York",
        validFrom: null,
        validTo: null,
      });
    }
  }
  rules.push({
    weekday: 3,
    startLocal: "05:00",
    endLocal: "09:00",
    tz: "America/Los_Angeles",
    validFrom: null,
    validTo: null,
  });

  const rangeStart = utc(2027, 3, 8, 5); // Monday 2027-03-08 00:00 EST; spans the 14 March change
  const busy: Interval[] = [];
  for (let k = 0; k < 200; k++) {
    const startAt = rangeStart + rand(14 * 96) * 900 + rand(4) * 300;
    busy.push({ startAt, endAt: startAt + (30 + rand(60)) * 60 });
  }
  const occurrences: Occurrence[] = [];
  for (let k = 0; k < 20; k++) {
    const startAt = rangeStart + rand(14 * 96) * 900;
    occurrences.push({
      sessionTypeId: k % 4 === 0 ? "st" : `other-${k % 3}`,
      startAt,
      endAt: startAt + 3600,
      capacity: 4,
      liveSeats: 1 + rand(3),
      bufferBeforeMin: 10,
      bufferAfterMin: 10,
    });
  }
  return {
    rules,
    overrides: [
      { localDate: "2027-03-10", startLocal: "12:00", endLocal: "14:00", kind: "closed" },
      { localDate: "2027-03-13", startLocal: "20:00", endLocal: "23:00", kind: "open" },
      { localDate: "2027-03-16", startLocal: "00:00", endLocal: "24:00", kind: "closed" },
    ],
    busy,
    occurrences,
    sessionType: {
      id: "st",
      minutes: 30,
      capacity: 4,
      bufferBeforeMin: 10,
      bufferAfterMin: 10,
      minNoticeHours: 0,
      maxDaysAhead: 60,
    },
    rangeStart,
    rangeEnd: rangeStart + 14 * 86_400,
    now: rangeStart - 3600,
    orgTz: "America/New_York",
  };
}

it("AC-6.4: 14 days, 200 busy blocks, computes in under 10 ms in workerd", ({ annotate }) => {
  const input = fixture();
  const first = availability(input);
  // Sanity: the fixture produces a real, busy-trimmed result.
  expect(first.length).toBeGreaterThan(100);
  for (let k = 0; k < 5; k++) availability(input); // warm up

  const runs: number[] = [];
  for (let k = 0; k < 30; k++) {
    const t0 = performance.now();
    availability(input);
    runs.push(performance.now() - t0);
  }
  const batch = 50;
  const b0 = performance.now();
  for (let k = 0; k < batch; k++) availability(input);
  const mean = (performance.now() - b0) / batch;

  // The cold first call builds every Intl formatter and offset cache from nothing.
  const c0 = performance.now();
  availability({ ...input, now: input.now + 1 });
  const cold = performance.now() - c0;

  runs.sort((a, b) => a - b);
  const median = runs[Math.floor(runs.length / 2)] as number;
  const worst = runs[runs.length - 1] as number;
  annotate(
    `availability: ${first.length} starts; median ${median} ms, worst ${worst} ms (1 ms clock), mean ${mean.toFixed(3)} ms over ${batch}, single extra call ${cold} ms`,
  );
  expect(median).toBeLessThan(10);
  expect(mean).toBeLessThan(10);
});
