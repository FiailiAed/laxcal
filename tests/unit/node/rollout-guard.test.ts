// Copyright 1822 LACROSSE LLC
import { expect, it } from "vitest";
import { judge } from "../../../scripts/rollout-guard.ts";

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
