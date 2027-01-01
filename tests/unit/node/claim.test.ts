// Copyright 1822 LACROSSE LLC
// PLAN 8.2, the pure half: claim cells, the calendar check of step 2 with its 3 second timeout and
// 20 minute fallback (with a fake provider and a fake clock), and the policy snapshot.
import { describe, expect, it } from "vitest";
import { claimCells } from "../../../src/domain/cells.ts";
import {
  checkCalendar,
  claimPlan,
  FREEBUSY_TIMEOUT_MS,
  HOLD_SECONDS,
  HOLDS_PER_NETWORK_PER_HOUR,
  LIVE_HOLDS_PER_EMAIL,
  policySnapshot,
  SYNC_FRESH_SECONDS,
} from "../../../src/domain/claim.ts";

const T = 1_894_021_200; // 2030-01-07 13:00 UTC, on the 15 minute grid
const interval = { startAt: T, endAt: T + 3600 };

describe("claimPlan", () => {
  it("uses the shared cell helper, buffers included", () => {
    const p = claimPlan({ minutes: 60, bufferBeforeMin: 10, bufferAfterMin: 5 }, T);
    expect(p.endAt).toBe(T + 3600);
    expect(p.interval).toEqual({ startAt: T - 600, endAt: T + 3900 });
    expect(p.cells).toEqual(claimCells(p.interval));
    expect(p.cells).toHaveLength(6); // 12:45 ... 14:00 (a buffer touching a cell claims it)
    expect([p.first, p.end]).toEqual([T - 900, T + 4500]);
  });

  it("without buffers claims exactly the session's cells", () => {
    const p = claimPlan({ minutes: 30, bufferBeforeMin: 0, bufferAfterMin: 0 }, T);
    expect(p.cells).toEqual([T, T + 900]);
    expect([p.first, p.end]).toEqual([T, T + 1800]);
  });

  it("an empty interval claims no cells", () => {
    const p = claimPlan({ minutes: 0, bufferBeforeMin: 0, bufferAfterMin: 0 }, T);
    expect(p.cells).toEqual([]);
    expect([p.first, p.end]).toEqual([0, 0]);
  });

  it("the limits are PLAN's numbers", () => {
    expect(HOLD_SECONDS).toBe(600);
    expect(HOLDS_PER_NETWORK_PER_HOUR).toBe(10);
    expect(LIVE_HOLDS_PER_EMAIL).toBe(2);
    expect(FREEBUSY_TIMEOUT_MS).toBe(3000);
    expect(SYNC_FRESH_SECONDS).toBe(1200);
  });
});

describe("PLAN 8.2 step 2: checkCalendar", () => {
  const never = () => new Promise<never>(() => {});
  const noSleep = () => never();
  const ok = (lastSyncAt: number | null) => ({ status: "ok" as const, lastSyncAt });

  it("without a connection, or one that needs reconnecting, asks nothing", async () => {
    let asked = 0;
    const fb = async () => {
      asked++;
      return [];
    };
    expect(await checkCalendar(null, fb, interval, T, noSleep)).toBe("free");
    expect(
      await checkCalendar({ status: "needs_reconnect", lastSyncAt: T }, fb, interval, T, noSleep),
    ).toBe("free");
    expect(asked).toBe(0);
  });

  it("busy time overlapping the claim interval is a conflict; touching is not", async () => {
    const at = (s: number, e: number) => async () => [{ startAt: s, endAt: e }];
    expect(await checkCalendar(ok(T), at(T + 1800, T + 1801), interval, T, noSleep)).toBe(
      "conflict",
    );
    expect(await checkCalendar(ok(T), at(T - 60, T), interval, T, noSleep)).toBe("free");
    expect(await checkCalendar(ok(T), at(T + 3600, T + 7200), interval, T, noSleep)).toBe("free");
    expect(await checkCalendar(ok(T), async () => [], interval, T, noSleep)).toBe("free");
  });

  it("an error proceeds when the last sync is under 20 minutes old, else refuses", async () => {
    const fail = () => Promise.reject(new Error("google down"));
    const now = T;
    expect(
      await checkCalendar(ok(now - SYNC_FRESH_SECONDS + 1), fail, interval, now, noSleep),
    ).toBe("free");
    expect(await checkCalendar(ok(now - SYNC_FRESH_SECONDS), fail, interval, now, noSleep)).toBe(
      "unavailable",
    );
    expect(await checkCalendar(ok(null), fail, interval, now, noSleep)).toBe("unavailable");
  });

  it("no answer within 3 seconds is treated like an error", async () => {
    const waited: number[] = [];
    const sleep = async (ms: number) => {
      waited.push(ms);
    };
    expect(await checkCalendar(ok(T - 60), never, interval, T, sleep)).toBe("free");
    expect(await checkCalendar(ok(T - 3600), never, interval, T, sleep)).toBe("unavailable");
    expect(waited).toEqual([3000, 3000]);
  });

  it("an answer before the timeout wins", async () => {
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms / 1000));
    const quick = async () => [{ startAt: T, endAt: T + 60 }];
    expect(await checkCalendar(ok(null), quick, interval, T, sleep)).toBe("conflict");
  });
});

describe("policySnapshot", () => {
  it("copies the cutoff and refund rule the booking keeps", () => {
    expect(
      JSON.parse(policySnapshot({ cancelCutoffHours: 168, refundRule: "full_before_cutoff" })),
    ).toEqual({ cancelCutoffHours: 168, refundRule: "full_before_cutoff" });
  });
});
