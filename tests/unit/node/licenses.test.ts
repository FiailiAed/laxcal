// Copyright 1822 LACROSSE LLC
import { expect, it } from "vitest";
import { allowed } from "../../../scripts/lib/licenses.ts";

it("accepts a single allowed license", () => {
  expect(allowed("MIT")).toBe(true);
  expect(allowed("GPL-3.0")).toBe(false);
});
it("plain OR: one allowed alternative is enough", () => {
  expect(allowed("GPL-3.0 OR MIT")).toBe(true);
  expect(allowed("GPL-3.0 OR LGPL-3.0")).toBe(false);
});
it("plain AND: all must be allowed", () => {
  expect(allowed("MIT AND Apache-2.0")).toBe(true);
  expect(allowed("MIT AND GPL-3.0")).toBe(false);
  expect(allowed("Apache-2.0 AND LGPL-3.0-or-later AND MIT")).toBe(false);
});
it("honours parentheses", () => {
  expect(allowed("GPL-3.0 AND (MIT OR Apache-2.0)")).toBe(false);
  expect(allowed("(MIT OR Apache-2.0) AND ISC")).toBe(true);
  expect(allowed("MIT AND (GPL-3.0 OR (ISC AND BSD-2-Clause))")).toBe(true);
  expect(allowed("MIT AND (GPL-3.0 OR (ISC AND LGPL-3.0))")).toBe(false);
});
it("AND binds tighter than OR", () => {
  expect(allowed("MIT OR GPL-3.0 AND GPL-2.0")).toBe(true);
  expect(allowed("GPL-3.0 AND MIT OR GPL-2.0")).toBe(false);
});
it("fails closed on anything it cannot parse", () => {
  for (const bad of ["", "UNKNOWN", "(MIT", "MIT)", "MIT OR", "AND MIT", "MIT MIT", "MIT WITH"]) {
    expect(allowed(bad), bad).toBe(false);
  }
});
