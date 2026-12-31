// Copyright 1822 LACROSSE LLC
import { expect, it } from "vitest";
import { ALLOW, allowed, allowedFor, isDevOnly } from "../../../scripts/lib/licenses.ts";

// D17: LGPL is allowed for dev-only lockfile entries, never for packages that ship.
it("D17: LGPL passes on a dev-only package and fails on a shipped one", () => {
  for (const lic of ["LGPL-3.0-or-later", "LGPL-2.1-only", "LGPL-3.0", "LGPL-2.1+"]) {
    expect(allowedFor(lic, true), lic).toBe(true);
    expect(allowedFor(lic, false), lic).toBe(false);
  }
});
it("D17: GPL and AGPL still fail on a dev-only package", () => {
  for (const lic of ["GPL-3.0", "GPL-3.0-or-later", "GPL-2.0-only", "AGPL-3.0-only"]) {
    expect(allowedFor(lic, true), lic).toBe(false);
  }
});
it("D17: an AND expression with LGPL passes for dev-only and fails for shipped", () => {
  const expr = "Apache-2.0 AND LGPL-3.0-or-later AND MIT";
  expect(allowedFor(expr, true)).toBe(true);
  expect(allowedFor(expr, false)).toBe(false);
  expect(allowedFor("Apache-2.0 AND LGPL-3.0-or-later AND GPL-3.0", true)).toBe(false);
});
it("D17: the strict list is unchanged and the parser still fails closed for dev-only", () => {
  expect([...ALLOW].sort()).toEqual(
    [
      "MIT",
      "ISC",
      "BSD-2-Clause",
      "BSD-3-Clause",
      "Apache-2.0",
      "0BSD",
      "BlueOak-1.0.0",
      "CC0-1.0",
      "CC-BY-4.0",
      "Python-2.0",
      "MPL-2.0",
    ].sort(),
  );
  expect(allowed("LGPL-3.0-or-later")).toBe(false);
  for (const bad of ["", "UNKNOWN", "(LGPL-3.0", "LGPL-3.0 OR", "AND LGPL-3.0", "LGPL-3.0 WITH"]) {
    expect(allowedFor(bad, true), bad).toBe(false);
  }
});
it("D17: only an explicit dev: true counts as dev-only", () => {
  expect(isDevOnly({ dev: true })).toBe(true);
  expect(isDevOnly({ dev: true, optional: true })).toBe(true);
  for (const e of [
    {},
    { devOptional: true },
    { optional: true },
    { dev: false },
    { dev: "true" },
    { dev: 1 },
    null,
    undefined,
    "dev",
  ]) {
    expect(isDevOnly(e), JSON.stringify(e)).toBe(false);
  }
});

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
