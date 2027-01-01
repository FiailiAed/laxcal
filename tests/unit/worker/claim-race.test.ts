// Copyright 1822 LACROSSE LLC
// AC-7.4: 500 concurrent booking POSTs across overlapping session types for one trainer, through
// the real route (POST /{org}/{session}/book), against the local D1. Afterwards I1 and I2 are
// checked with SQL over the database itself, not over what the responses said.
//
// I1: for one trainer, no 15 minute cell is claimed by two occurrences that each have a live
//     booking. Checked two ways: no two live occurrences have overlapping claim cell spans, and
//     every cell of every live occurrence is held in slot_claims by that occurrence.
// I2: live bookings on an occurrence never exceed its capacity.
//
// Mutation check (WP7 report): with the capacity guard of src/db/claims.ts removed, the I2
// assertion fails; with its slot_claims insert changed to INSERT OR IGNORE (no primary key
// conflict), the I1 assertions fail.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../../src/index.ts";
import { issueFormToken } from "../../../src/platform/form-token.ts";
import { bookingOrg, TUESDAY_9AM } from "../../fixtures/db/booking.ts";
import { FIXTURE_NOW, seed } from "../../fixtures/db/core.ts";
import { rawSql } from "../../fixtures/db/raw.ts";

const NOW = FIXTURE_NOW;
const POSTS = 500;

// Overlapping types for one trainer: different lengths, buffers and capacities.
const ORG = bookingOrg("wp7race", [
  { slug: "solo60", minutes: 60 },
  { slug: "group30", minutes: 30, capacity: 3, bufferAfterMin: 15 },
  { slug: "pair45", minutes: 45, capacity: 2, bufferBeforeMin: 15 },
  { slug: "long90", minutes: 90 },
]);
const TYPES = Object.keys(ORG.typeIds);
/** 13 starts, 09:00 to 12:00 every 15 minutes on one Tuesday: every type overlaps every other. */
const STARTS = Array.from({ length: 13 }, (_, i) => TUESDAY_9AM + i * 900);

const app = createApp({
  fetch: () => {
    throw new Error("no outbound calls");
  },
  now: () => NOW,
  sleep: async () => {},
});

/** Deterministic choices (mulberry32), so a failure can be replayed. */
function prng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LIVE = "(b.status = 'confirmed' OR (b.status = 'held' AND b.hold_expires_at > ?2))";
// Live occurrences of the trainer with their claim cell span [f, e) (src/domain/cells.ts).
const LIVE_SPANS = `live_occ AS (
  SELECT o.id,
    ((o.start_at - st.buffer_before_min * 60) / 900) * 900 AS f,
    ((o.end_at + st.buffer_after_min * 60 + 899) / 900) * 900 AS e
  FROM occurrences o JOIN session_types st ON st.id = o.session_type_id
  WHERE o.trainer_id = ?1 AND EXISTS (SELECT 1 FROM bookings b WHERE b.occurrence_id = o.id AND ${LIVE}))`;

const one = async (sql: string) =>
  (await rawSql.prepare(sql).bind(ORG.trainerId, NOW).first<{ n: number }>())?.n ?? -1;

beforeAll(async () => {
  await seed(rawSql, ORG.fixture);
});

describe("AC-7.4: 500 concurrent POSTs for one trainer", () => {
  const statuses: number[] = [];

  it("every POST is answered: 303 booked, or 409 with the time list", async () => {
    const key = (env as unknown as { FORM_TOKEN_KEY: string }).FORM_TOKEN_KEY;
    const rand = prng(7);
    const requests = await Promise.all(
      Array.from({ length: POSTS }, async (_, i) => {
        const type = TYPES[Math.floor(rand() * TYPES.length)] ?? "solo60";
        const startAt = STARTS[Math.floor(rand() * STARTS.length)] ?? TUESDAY_9AM;
        const token = await issueFormToken(
          key,
          { orgId: ORG.orgId, sessionTypeId: ORG.typeIds[type] ?? "", startAt },
          NOW,
        );
        return { i, type, startAt, token };
      }),
    );
    const responses = await Promise.all(
      requests.map((r) =>
        app.request(
          `/${ORG.slug}/${r.type}/book`,
          {
            method: "POST",
            headers: {
              "content-type": "application/x-www-form-urlencoded",
              // One network per booker, so SEC5's per-network limit is not what stops them.
              "CF-Connecting-IP": `10.${(r.i >> 8) & 255}.${r.i & 255}.1`,
            },
            body: new URLSearchParams({
              start: String(r.startAt),
              _token: r.token,
              name: `Racer ${r.i}`,
              email: `racer-${r.i}@example.com`,
              phone: "",
              athlete: "Sam",
              website: "",
            }),
          },
          env,
        ),
      ),
    );
    for (const res of responses) statuses.push(res.status);
    const counts = statuses.reduce<Record<number, number>>(
      (m, s) => Object.assign(m, { [s]: (m[s] ?? 0) + 1 }),
      {},
    );
    console.log(`AC-7.4 responses: ${JSON.stringify(counts)}`);
    expect(statuses).toHaveLength(POSTS);
    expect(statuses.every((s) => s === 303 || s === 409)).toBe(true);
    // The race really happened: most POSTs lost, and more than one won.
    expect(counts[409] ?? 0).toBeGreaterThan(POSTS / 2);
    expect(counts[303] ?? 0).toBeGreaterThan(1);
  }, 300_000);

  it("the database agrees with the responses: one booking per 303, all confirmed", async () => {
    const booked = statuses.filter((s) => s === 303).length;
    const n = await one(
      `SELECT COUNT(*) AS n FROM bookings b JOIN occurrences o ON o.id = b.occurrence_id
       WHERE o.trainer_id = ?1 AND b.status = 'confirmed' AND ?2 > 0`,
    );
    expect(n).toBe(booked);
  });

  it("I1: no cell is claimed by two occurrences that each have a live booking", async () => {
    // Literal: a cell names one occurrence (slot_claims primary key), so count per cell.
    expect(
      await one(`SELECT COUNT(*) AS n FROM (SELECT cell_start FROM slot_claims
        WHERE trainer_id = ?1 AND ?2 > 0 GROUP BY cell_start HAVING COUNT(DISTINCT occurrence_id) > 1)`),
    ).toBe(0);
    // No two live occurrences have overlapping claim cell spans.
    expect(
      await one(`WITH ${LIVE_SPANS}
        SELECT COUNT(*) AS n FROM live_occ x JOIN live_occ y ON x.id < y.id
        WHERE x.f < y.e AND y.f < x.e`),
    ).toBe(0);
    // Every cell of every live occurrence is held in slot_claims by that occurrence.
    expect(
      await one(`WITH RECURSIVE ${LIVE_SPANS},
        cells(id, c, e) AS (SELECT id, f, e FROM live_occ
          UNION ALL SELECT id, c + 900, e FROM cells WHERE c + 900 < e)
        SELECT COUNT(*) AS n FROM cells WHERE NOT EXISTS (SELECT 1 FROM slot_claims s
          WHERE s.trainer_id = ?1 AND s.cell_start = cells.c AND s.occurrence_id = cells.id)`),
    ).toBe(0);
    // The check is not vacuous: there are live occurrences and claims.
    expect(await one(`WITH ${LIVE_SPANS} SELECT COUNT(*) AS n FROM live_occ`)).toBeGreaterThan(1);
  });

  it("I2: live bookings on an occurrence never exceed its capacity", async () => {
    expect(
      await one(`SELECT COUNT(*) AS n FROM occurrences o WHERE o.trainer_id = ?1
        AND (SELECT COUNT(*) FROM bookings b WHERE b.occurrence_id = o.id AND ${LIVE}) > o.capacity`),
    ).toBe(0);
    // Not vacuous: at least one occurrence with capacity > 1 took more than one booking.
    expect(
      await one(`SELECT COUNT(*) AS n FROM occurrences o WHERE o.trainer_id = ?1 AND o.capacity > 1
        AND (SELECT COUNT(*) FROM bookings b WHERE b.occurrence_id = o.id AND ${LIVE}) > 1`),
    ).toBeGreaterThan(0);
  });
});
