// Copyright 1822 LACROSSE LLC
// /app/start input rules: slug (AC-4.4, P6), name and time zone.
import { describe, expect, it } from "vitest";
import {
  checkName,
  checkSlug,
  checkTimeZone,
  RESERVED_SLUGS,
  SLUG_MAX,
} from "../../../src/domain/org-setup.ts";

describe("checkSlug", () => {
  it("P6 lists exactly the reserved words of the plan", () => {
    expect([...RESERVED_SLUGS].sort()).toEqual(
      [
        "app",
        "admin",
        "b",
        "login",
        "auth",
        "webhooks",
        "healthz",
        "privacy",
        "terms",
        "static",
      ].sort(),
    );
  });

  it.each(RESERVED_SLUGS)("rejects the reserved word %s, in any case and with spaces", (w) => {
    for (const input of [w, w.toUpperCase(), ` ${w} `]) {
      expect(checkSlug(input)).toEqual({
        ok: false,
        error: "That link name is reserved. Choose another.",
      });
    }
  });

  it.each(["abc", "a1b", "sj-shamrocks", "1822", "a-b-c", "x".repeat(SLUG_MAX)])(
    "accepts %s",
    (s) => {
      expect(checkSlug(s)).toEqual({ ok: true, value: s });
    },
  );

  it("trims and lower-cases", () => {
    expect(checkSlug("  SJ-Shamrocks ")).toEqual({ ok: true, value: "sj-shamrocks" });
  });

  it.each(["", "ab", "x".repeat(SLUG_MAX + 1)])("rejects the length of %j", (s) => {
    expect(checkSlug(s)).toEqual({ ok: false, error: "Use 3 to 40 characters." });
  });

  it.each(["-abc", "abc-", "a--b", "a_b", "a b", "a.b", "a/b", "ünï", "a%2fb", "app/x"])(
    "rejects the characters of %j",
    (s) => {
      const r = checkSlug(s);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error).toContain("single hyphens");
    },
  );

  it("near misses of reserved words are allowed", () => {
    expect(checkSlug("apps").ok).toBe(true);
    expect(checkSlug("admins").ok).toBe(true);
  });
});

describe("checkName", () => {
  it("trims and collapses spaces", () => {
    expect(checkName("  Test   Club ")).toEqual({ ok: true, value: "Test Club" });
  });
  it("rejects empty, too long and control characters", () => {
    expect(checkName("   ").ok).toBe(false);
    expect(checkName("x".repeat(81)).ok).toBe(false);
    expect(checkName("x".repeat(80)).ok).toBe(true);
    expect(checkName("a\u0000b")).toEqual({ ok: false, error: "Remove the special characters." });
  });
  it.each([
    ["right-to-left override", "Club\u202Egnp.exe"],
    ["left-to-right embedding", "\u202AClub"],
    ["right-to-left isolate", "Club\u2067x"],
    ["zero-width space", "Cl\u200Bub"],
    ["zero-width joiner", "Cl\u200Dub"],
    ["soft hyphen", "Cl\u00ADub"],
  ])("rejects a Unicode format character (%s)", (_label, name) => {
    expect(checkName(name)).toEqual({ ok: false, error: "Remove the special characters." });
  });
  it("a byte order mark counts as white space in JavaScript, so it is trimmed or collapsed", () => {
    expect(checkName("\uFEFFClub")).toEqual({ ok: true, value: "Club" });
    expect(checkName("Cl\uFEFFub")).toEqual({ ok: true, value: "Cl ub" });
  });
  it("accepts ordinary non-ASCII letters and punctuation", () => {
    expect(checkName("Équipe Müller – 1822")).toEqual({ ok: true, value: "Équipe Müller – 1822" });
  });
});

describe("checkTimeZone", () => {
  it("accepts IANA zones in their canonical spelling", () => {
    expect(checkTimeZone("America/New_York")).toEqual({ ok: true, value: "America/New_York" });
    expect(checkTimeZone(" america/phoenix ")).toEqual({ ok: true, value: "America/Phoenix" });
    expect(checkTimeZone("UTC")).toEqual({ ok: true, value: "UTC" });
  });
  it("rejects unknown, empty and overlong input", () => {
    expect(checkTimeZone("Mars/Olympus").ok).toBe(false);
    expect(checkTimeZone("").ok).toBe(false);
    expect(checkTimeZone("A".repeat(65)).ok).toBe(false);
  });
});
