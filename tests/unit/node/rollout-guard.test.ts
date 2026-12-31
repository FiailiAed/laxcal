// Copyright 1822 LACROSSE LLC
import { expect, it } from "vitest";
import { judge, parseRounds, runGuard, type Sample } from "../../../scripts/rollout-guard.ts";

it("passes healthy samples", () => {
  expect(judge([{ requests: 1000, errors: 10, p95Ms: 150 }])).toBeNull();
});
it("breaches above 1% errors", () => {
  expect(judge([{ requests: 1000, errors: 11, p95Ms: 10 }])).toContain("error rate");
});
it("breaches above 150 ms p95", () => {
  expect(judge([{ requests: 1000, errors: 0, p95Ms: 151 }])).toContain("p95");
});
it("fails closed with no data", () => {
  expect(judge([])).toContain("no data");
  expect(judge([{ requests: 0, errors: 0, p95Ms: 0 }])).toContain("no data");
});

const good: Sample = { requests: 100, errors: 0, p95Ms: 10 };

it("GUARD_ROUNDS must be an integer >= 1", () => {
  expect(parseRounds(undefined)).toBe(10);
  expect(parseRounds("3")).toBe(3);
  for (const bad of ["0", "NaN", "-1", "1.5", "abc"]) expect(parseRounds(bad)).toBeNull();
});

it("exits 2 when rounds is invalid, never 0", async () => {
  expect(await runGuard(null, 0, async () => good, "v")).toBe(2);
  expect(await runGuard(parseRounds("0"), 0, async () => good, "v")).toBe(2);
  expect(await runGuard(parseRounds("NaN"), 0, async () => good, "v")).toBe(2);
});

it("exits 2 when every sample has zero requests", async () => {
  const empty: Sample = { requests: 0, errors: 0, p95Ms: 0 };
  expect(await runGuard(2, 0, async () => empty, "v")).toBe(2);
});

it("exits 2 when the fetcher throws, 0 when healthy", async () => {
  const boom = async (): Promise<Sample> => {
    throw new Error("UNVERIFIED");
  };
  expect(await runGuard(1, 0, boom, "v")).toBe(2);
  expect(await runGuard(2, 0, async () => good, "v")).toBe(0);
});
