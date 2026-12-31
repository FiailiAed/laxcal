// Copyright 1822 LACROSSE LLC
// AC-3.4: the budget fixtures are deterministic, the committed SQL matches the builders, and the
// data holds no real-looking personal data (SEC8).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { base32, newId } from "../../../src/db/ids.ts";
import { BUDGET_FIXTURES, CONFIRMED_LINK, LINK_HASH } from "../../fixtures/db/budget.ts";
import { fid, TABLE_ORDER, toSql } from "../../fixtures/db/core.ts";

const names = Object.keys(BUDGET_FIXTURES) as (keyof typeof BUDGET_FIXTURES)[];

describe("ids", () => {
  it("newId is 26 base32 characters from 16 random bytes", () => {
    const ids = new Set(Array.from({ length: 1000 }, newId));
    expect(ids.size).toBe(1000);
    for (const id of ids) expect(id).toMatch(/^[a-z2-7]{26}$/);
  });

  it("base32 matches RFC 4648 test vectors (lower case, no padding)", () => {
    const enc = (s: string) => base32(new TextEncoder().encode(s));
    expect(enc("")).toBe("");
    expect(enc("f")).toBe("my");
    expect(enc("fo")).toBe("mzxq");
    expect(enc("foo")).toBe("mzxw6");
    expect(enc("foob")).toBe("mzxw6yq");
    expect(enc("fooba")).toBe("mzxw6ytb");
    expect(enc("foobar")).toBe("mzxw6ytboi");
  });

  it("fixture ids are shaped like real ids and stable", () => {
    expect(fid("x")).toMatch(/^[a-z2-7]{26}$/);
    expect(fid("x")).toBe(fid("x"));
    expect(fid("x")).not.toBe(fid("y"));
  });
});

describe("budget fixtures", () => {
  it("cover every budget fixture of PLAN 9.1 that needs data", () => {
    expect(names.sort()).toEqual(
      [
        "admin",
        "book-page",
        "bookings-page",
        "confirmed-booking",
        "lists",
        "org-page",
        "session-page",
        "week",
      ].sort(),
    );
  });

  it.each(names)("%s is deterministic", (name) => {
    expect(toSql(BUDGET_FIXTURES[name]())).toBe(toSql(BUDGET_FIXTURES[name]()));
  });

  it.each(names)(
    "tests/fixtures/budget/%s.sql matches its builder (regenerate with write-sql.ts)",
    (name) => {
      expect(readFileSync(`tests/fixtures/budget/${name}.sql`, "utf8")).toBe(
        toSql(BUDGET_FIXTURES[name]()),
      );
    },
  );

  it("no stray SQL files", () => {
    expect(readdirSync("tests/fixtures/budget").sort()).toEqual(
      names.map((n) => `${n}.sql`).sort(),
    );
  });

  it.each(names)("%s holds only fake contact data", (name) => {
    const fx = BUDGET_FIXTURES[name]();
    for (const t of TABLE_ORDER) {
      for (const row of fx.rows[t] ?? []) {
        for (const [col, v] of Object.entries(row)) {
          if (/email|recipient/.test(col) && typeof v === "string")
            expect(v).toMatch(/@example\.com$/);
          if (/phone/.test(col) && typeof v === "string") expect(v).toMatch(/^\+1 555 01\d\d$/);
          if (/token_hash$/.test(col) && typeof v === "string") expect(v).toMatch(/^[0-9a-f]{64}$/);
        }
      }
    }
  });

  it("the confirmed booking's stored hash is the SHA-256 of its link token", () => {
    expect(createHash("sha256").update(CONFIRMED_LINK).digest("hex")).toBe(LINK_HASH);
    expect(Buffer.from(CONFIRMED_LINK, "base64url")).toHaveLength(16);
  });
});
