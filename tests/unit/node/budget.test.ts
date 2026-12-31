// Copyright 1822 LACROSSE LLC
import { expect, it } from "vitest";
import {
  evaluate,
  formatTable,
  LIMIT,
  measure,
  type Row,
  WARN,
} from "../../../scripts/lib/budget-core.ts";

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 \n";

/** Deterministic page whose body is `n` pseudo-random characters. */
const MAX_CHARS = 30000;
const pool = new Map<number, string>();
function page(n: number, seed: number): string {
  let all = pool.get(seed);
  if (!all) {
    const rnd = mulberry32(seed);
    const chars: string[] = [];
    for (let i = 0; i < MAX_CHARS; i++)
      chars.push(ALPHABET[Math.floor(rnd() * ALPHABET.length)] ?? "a");
    all = chars.join("");
    pool.set(seed, all);
  }
  return `<!doctype html><title>t</title><p>${all.slice(0, n)}</p>`;
}

const q4 = (n: number, seed: number) => measure(page(n, seed)).q4;

/** Smallest length whose size is >= target (size is near monotonic), then scan nearby for exact. */
function findExact(target: number, seed: number): string | undefined {
  let lo = 1;
  let hi = MAX_CHARS;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (q4(mid, seed) < target) lo = mid + 1;
    else hi = mid;
  }
  for (let n = Math.max(1, lo - 40); n <= lo + 40; n++) {
    if (q4(n, seed) === target) return page(n, seed);
  }
  return undefined;
}

function findAcrossSeeds(target: number): string {
  for (let seed = 1; seed <= 20; seed++) {
    const p = findExact(target, seed);
    if (p) return p;
  }
  throw new Error(`no fixture page with exactly ${target} bytes at Brotli q4`);
}

const row = (html: string): Row => ({ name: "fixture", path: "/fixture", ...measure(html) });

it("a 14,000 byte page passes and a 14,001 byte page fails (AC-1.3)", () => {
  const ok = findAcrossSeeds(14000);
  const over = findAcrossSeeds(14001);
  expect(measure(ok).q4).toBe(14000);
  expect(measure(over).q4).toBe(14001);
  expect(LIMIT).toBe(14000);
  expect(evaluate([row(ok)]).failures).toEqual([]);
  expect(evaluate([row(over)]).failures).toHaveLength(1);
}, 120_000);

it("a 12,001 byte page warns and does not fail", () => {
  const warn = findAcrossSeeds(12001);
  expect(measure(warn).q4).toBe(12001);
  expect(WARN).toBe(12000);
  const r = evaluate([row(warn)]);
  expect(r.failures).toEqual([]);
  expect(r.warnings).toHaveLength(1);
}, 120_000);

it("judges q4 only and reports q11 without judging it (D24)", () => {
  expect(measure(page(3000, 1)).q11).toBeGreaterThan(0);
  const r = evaluate([{ name: "a", path: "/a", q11: 99999, q4: 100, raw: 1 }]);
  expect(r).toEqual({ failures: [], warnings: [] });
  const over = evaluate([{ name: "a", path: "/a", q11: 100, q4: LIMIT + 1, raw: 1 }]);
  expect(over.failures).toEqual(["a (/a): 14001 bytes > 14000 (Brotli q4)"]);
});

it("tables the q4 delta from main, and says new when main has no q4", () => {
  const now = { name: "a", path: "/a", q11: 90, q4: 110, raw: 200 };
  expect(formatTable([now], [{ ...now, q4: 100 }])).toContain(
    "| a | /a | 200 | 110 | +10 | 90 | ok |",
  );
  const old = { name: "a", path: "/a", q11: 90, raw: 200 } as Row;
  expect(formatTable([now], [old])).toContain("| a | /a | 200 | 110 | new | 90 | ok |");
});
