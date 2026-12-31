// Copyright 1822 LACROSSE LLC
// AC-3.2 / SEC4: every exported function in src/db takes orgId as its first parameter, unless its
// module lists it in `UNSCOPED` with a reason (public slug or token lookups, sign-in, admin).
//
// How: each module is imported and the parameter list of every exported function is read from
// the function's source text (Function.prototype.toString). The TypeScript in this repo is 7.x,
// which ships no JavaScript compiler API, so this convention check stands in for an AST rule.
// Parameter names survive the transform, which the "detector" case below proves.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

function firstParam(fn: (...args: never[]) => unknown): string {
  const text = fn.toString();
  const m =
    /^[^(]*\(\s*([A-Za-z_$][\w$]*)/.exec(text) ??
    /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*=>/.exec(text);
  return m?.[1] ?? "";
}

function walk(d: string): string[] {
  return readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

// Recursive, so a module in a subfolder of src/db is checked too. Paths are relative to src/db.
const files = walk("src/db")
  .filter((f) => f.endsWith(".ts"))
  .map((f) => relative("src/db", f));

type Mod = Record<string, unknown> & { UNSCOPED?: readonly string[] };

describe("SEC4: orgId first in src/db", () => {
  it("the module walk includes subfolders", () => {
    const tmp = walk("tests/fixtures").map((f) => relative("tests/fixtures", f));
    expect(tmp).toEqual(expect.arrayContaining([join("db", "core.ts")]));
  });

  it("finds the db modules", () => {
    expect(files).toEqual(expect.arrayContaining(["bookings.ts", "session-types.ts", "users.ts"]));
  });

  it.each(files)("src/db/%s", async (f) => {
    const mod = (await import(resolve("src/db", f))) as Mod;
    const unscoped = new Set(mod.UNSCOPED ?? []);
    const functions = Object.entries(mod).filter(
      (e): e is [string, (...args: never[]) => unknown] => typeof e[1] === "function",
    );
    for (const name of unscoped) {
      expect(typeof mod[name], `${f}: UNSCOPED lists missing export ${name}`).toBe("function");
    }
    // Helpers that are not queries take no database handle and are exempt by name.
    const helpers = new Set(["live", "base32", "newId", "unwrap"]);
    for (const [name, fn] of functions) {
      if (unscoped.has(name) || helpers.has(name)) continue;
      expect(firstParam(fn), `${f}: ${name} must take orgId first`).toBe("orgId");
    }
  });

  it("the detector reads parameter names", () => {
    expect(
      firstParam(function f(orgId: string, db: unknown) {
        return [orgId, db];
      }),
    ).toBe("orgId");
    expect(firstParam(async (slug: string) => slug)).toBe("slug");
    expect(
      firstParam(async function g(db: unknown) {
        return db;
      }),
    ).toBe("db");
  });

  it("every src/db module is planned and isolation-tested by the Workers tests", () => {
    const modules = files.filter((f) => !["ids.ts", "live.ts", "handle.ts"].includes(f));
    for (const test of ["query-plans.test.ts", "org-isolation.test.ts"]) {
      const text = readFileSync(`tests/unit/worker/${test}`, "utf8");
      for (const f of modules)
        expect(text, `${test} must import src/db/${f}`).toContain(`src/db/${f}"`);
    }
  });
});
