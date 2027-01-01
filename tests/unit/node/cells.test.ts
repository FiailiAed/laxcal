// Copyright 1822 LACROSSE LLC
// The shared 15 minute cell helper (PLAN 8.2, I1). WP7's claim code writes these cells.
import { describe, expect, it } from "vitest";
import { CELL_SECONDS, cellSpan, claimCells, claimInterval } from "../../../src/domain/cells.ts";

const T = 1_800_000_000; // a multiple of 900: 2027-01-15T08:00:00Z

describe("cells", () => {
  it("cells are 15 minutes on the UTC grid", () => {
    expect(CELL_SECONDS).toBe(900);
    expect(T % CELL_SECONDS).toBe(0);
  });

  it("claimInterval adds the buffers in minutes around the occurrence", () => {
    expect(claimInterval(T, T + 3600, 10, 5)).toEqual({ startAt: T - 600, endAt: T + 3900 });
    expect(claimInterval(T, T + 3600, 0, 0)).toEqual({ startAt: T, endAt: T + 3600 });
  });

  it("an aligned interval covers exactly its own cells", () => {
    expect(claimCells({ startAt: T, endAt: T + 3600 })).toEqual([T, T + 900, T + 1800, T + 2700]);
  });

  it("a partly covered cell counts, at either end", () => {
    expect(claimCells(claimInterval(T, T + 1800, 5, 5))).toEqual([T - 900, T, T + 900, T + 1800]);
    expect(cellSpan({ startAt: T + 1, endAt: T + 2 })).toEqual({ first: T, end: T + 900 });
  });

  it("touching intervals share no cell", () => {
    const a = claimCells({ startAt: T, endAt: T + 1800 });
    const b = claimCells({ startAt: T + 1800, endAt: T + 3600 });
    expect(a.filter((c) => b.includes(c))).toEqual([]);
  });

  it("an empty or inverted interval covers no cells", () => {
    expect(claimCells({ startAt: T, endAt: T })).toEqual([]);
    expect(claimCells({ startAt: T + 900, endAt: T })).toEqual([]);
  });
});
