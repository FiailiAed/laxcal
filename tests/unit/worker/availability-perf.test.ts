// Copyright 1822 LACROSSE LLC
// AC-6.4: 14 days for one trainer with 200 busy blocks computes in under 10 ms in the Workers test
// runtime (workerd, via @cloudflare/vitest-plugin). C3 gives availability 10 ms of the 100 ms budget.
// The fixture is harsher than the AC: 50 weekly rules (the D28 maximum) in two zones, overrides,
// 20 live occurrences, buffers, and a range across the US spring forward change.
// This file runs alone in the `perf` project (`npm run test:perf`, and a step of CI check 3), never
// beside the other tests, so a busy neighbour cannot stretch the tail (see vitest.config.ts).
// workerd's clock has 1 ms resolution. The gate: a batch of 200 warm single calls, each with a
// different `now`, must have p95 and p99 under 10 ms (up to 3 batches; see the test). The maximum
// is reported, not gated. The first call in a fresh isolate is also reported, not gated: it builds
// the Intl formatters (about 1 ms each, more on a cold isolate) and memoizes the Intl offsets it
// reads, which later calls reuse. A call for dates no earlier call touched (warm formatters, no
// memoized offsets) is reported too.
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

const pct = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] as number;

it("AC-6.4: 14 days, 200 busy blocks: p95 and p99 of 200 warm calls under 10 ms in workerd", async ({
  annotate,
}) => {
  const input = fixture();
  // First call in this isolate: this file's module instance has built no formatter yet.
  const f0 = performance.now();
  const first = availability(input);
  const firstCall = performance.now() - f0;
  // Sanity: the fixture produces a real, busy-trimmed result.
  expect(first.length).toBeGreaterThan(100);
  for (let k = 0; k < 10; k++) availability({ ...input, now: input.now - k * 60 }); // warm up

  // Up to 3 batches of 200 warm calls. A batch passes when its p95 and p99 are under 10 ms; the
  // first passing batch ends the test. Run alone, every batch passes with p99 1-4 ms; with the
  // property tests on the other CPU, a preempted call loses a scheduler slice (about 10 ms), which
  // is not the engine's cost, so one bad batch may be retried. Every batch is reported. The file
  // now runs alone (project perf), so the retry is a second line of defence.
  const batches: string[] = [];
  let passed = false;
  for (let b = 0; b < 3 && !passed; b++) {
    const runs: number[] = [];
    for (let k = 0; k < 200; k++) {
      const call = { ...input, now: input.now - 600 - (b * 200 + k) * 60 }; // a new now each call
      const t0 = performance.now();
      availability(call);
      runs.push(performance.now() - t0);
    }
    runs.sort((x, y) => x - y);
    const p95 = pct(runs, 95);
    const p99 = pct(runs, 99);
    const mean = runs.reduce((x, y) => x + y, 0) / runs.length;
    passed = p95 < 10 && p99 < 10;
    batches.push(
      `batch ${b + 1}: p50 ${pct(runs, 50)} ms, p95 ${p95} ms, p99 ${p99} ms, max ${runs[runs.length - 1]} ms, mean ${mean.toFixed(2)} ms`,
    );
  }
  // Warm formatters but no memoized offsets: the same week one year later (not gated).
  const year = 365 * 86_400;
  const y0 = performance.now();
  availability({
    ...input,
    now: input.now + year,
    rangeStart: input.rangeStart + year,
    rangeEnd: input.rangeEnd + year,
  });
  const newDates = performance.now() - y0;
  await annotate(
    `availability: ${first.length} starts; ${batches.join("; ")} (200 warm calls each, 1 ms clock); first call in this isolate ${firstCall} ms; first call for dates a year later ${newDates} ms`,
  );
  expect(passed, batches.join("; ")).toBe(true);
});
