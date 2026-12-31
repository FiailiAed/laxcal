// Copyright 1822 LACROSSE LLC
import { expect, it } from "vitest";
import { evaluate, LIMIT, measure, type Row, WARN } from "../../../scripts/lib/budget-core.ts";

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

const q11 = (n: number, seed: number) => measure(page(n, seed)).q11;

/** Smallest length whose size is >= target (size is near monotonic), then scan nearby for exact. */
function findExact(target: number, seed: number): string | undefined {
  let lo = 1;
  let hi = MAX_CHARS;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (q11(mid, seed) < target) lo = mid + 1;
    else hi = mid;
  }
  for (let n = Math.max(1, lo - 40); n <= lo + 40; n++) {
    if (q11(n, seed) === target) return page(n, seed);
  }
  return undefined;
}

function findAcrossSeeds(target: number): string {
  for (let seed = 1; seed <= 20; seed++) {
    const p = findExact(target, seed);
    if (p) return p;
  }
  throw new Error(`no fixture page with exactly ${target} bytes at Brotli q11`);
}

const row = (html: string): Row => ({ name: "fixture", path: "/fixture", ...measure(html) });

it("a 14,000 byte page passes and a 14,001 byte page fails (AC-1.3)", () => {
  const ok = findAcrossSeeds(14000);
  const over = findAcrossSeeds(14001);
  expect(measure(ok).q11).toBe(14000);
  expect(measure(over).q11).toBe(14001);
  expect(LIMIT).toBe(14000);
  expect(evaluate([row(ok)]).failures).toEqual([]);
  expect(evaluate([row(over)]).failures).toHaveLength(1);
}, 120_000);

it("a 12,001 byte page warns and does not fail", () => {
  const warn = findAcrossSeeds(12001);
  expect(measure(warn).q11).toBe(12001);
  expect(WARN).toBe(12000);
  const r = evaluate([row(warn)]);
  expect(r.failures).toEqual([]);
  expect(r.warnings).toHaveLength(1);
}, 120_000);

it("reports q4 without judging it", () => {
  const m = measure(page(3000, 1));
  expect(m.q4).toBeGreaterThan(0);
  expect(evaluate([{ name: "a", path: "/a", q11: 100, q4: 99999, raw: 1 }]).failures).toEqual([]);
});
