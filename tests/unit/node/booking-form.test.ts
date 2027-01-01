// Copyright 1822 LACROSSE LLC
// The booker form (PLAN 9.1) and its honeypot (SEC5).
import { describe, expect, it } from "vitest";
import { checkBooker, echo, type FieldName } from "../../../src/domain/booking-form.ts";

const good: Record<FieldName, string> = {
  name: "  Pat   Parent ",
  email: " Pat@Example.COM ",
  phone: "+1 (555) 010-0100",
  athlete: "Sam",
  website: "",
};

describe("checkBooker", () => {
  it("accepts a normal booker, tidies spaces and lower-cases the email", () => {
    expect(checkBooker(good)).toEqual({
      ok: true,
      value: {
        name: "Pat Parent",
        email: "pat@example.com",
        phone: "+1 (555) 010-0100",
        athlete: "Sam",
      },
    });
  });

  it("phone is optional", () => {
    const r = checkBooker({ ...good, phone: "   " });
    expect(r.ok && r.value.phone).toBeNull();
  });

  it("a filled honeypot is refused before anything else", () => {
    expect(checkBooker({ ...good, name: "", website: "http://spam.example" })).toEqual({
      ok: false,
      honeypot: true,
    });
  });

  it("says what to fix, in plain words", () => {
    expect(checkBooker({ name: "", email: "", phone: "", athlete: "", website: "" })).toEqual({
      ok: false,
      errors: {
        name: "Enter your name.",
        email: "Enter your email address.",
        athlete: "Enter the athlete's first name.",
      },
    });
    const r = checkBooker({
      name: "N".repeat(81),
      email: "not-an-email",
      phone: "call me",
      athlete: "A".repeat(41),
      website: "",
    });
    expect(r).toEqual({
      ok: false,
      errors: {
        name: "Use at most 80 characters.",
        email: "Enter an email address such as name@example.com.",
        phone: "Enter a phone number using digits, spaces and + ( ) - only, or leave it empty.",
        athlete: "Use at most 40 characters.",
      },
    });
  });

  it("counts characters as people do, and checks every limit", () => {
    expect(checkBooker({ ...good, name: "😀".repeat(80) }).ok).toBe(true);
    expect(checkBooker({ ...good, email: `${"a".repeat(250)}@x.co` }).ok).toBe(false);
    expect(checkBooker({ ...good, phone: "1".repeat(41) }).ok).toBe(false);
    expect(checkBooker({ ...good, phone: "12345" }).ok).toBe(false);
  });
});

describe("WP7 security review L4", () => {
  it("names are NFC-normalized", () => {
    const decomposed = checkBooker({ ...good, name: "Jose\u0301", athlete: "Zoe\u0308" });
    expect(decomposed.ok && [decomposed.value.name, decomposed.value.athlete]).toEqual([
      "Jos\u00e9",
      "Zo\u00eb",
    ]);
  });

  it("names typed with ZWNJ or ZWJ are accepted (review M1)", () => {
    const names = [
      "علی\u200Cرضا", // Persian, with a zero-width non-joiner
      "क्\u200Dष", // Devanagari conjunct with a zero-width joiner
      "Sam \u{1F468}\u200D\u{1F469}\u200D\u{1F467}", // emoji ZWJ sequence
    ];
    for (const name of names) {
      const r = checkBooker({ ...good, name, athlete: name });
      expect(r.ok, JSON.stringify(name)).toBe(true);
      expect(r.ok && r.value.name).toBe(name.normalize("NFC"));
    }
  });

  it("a soft hyphen is removed, not refused", () => {
    const r = checkBooker({ ...good, name: "Chris\u00ADtopher", athlete: "Ma\u00ADx" });
    expect(r.ok && [r.value.name, r.value.athlete]).toEqual(["Christopher", "Max"]);
  });

  it("controls, bidi marks and zero-width spaces are refused in names", () => {
    for (const bad of [
      "Pat\u202Eevil",
      "Pat\u200B",
      "\u2066Pat\u2069",
      "Pa\u0007t",
      "Pa\u0000t",
      "Pat\u200E",
      "Pat\u200F",
      "Pat\u202A",
      "Pa\u2060t",
      // Review L1: refused by category, not by a list of known characters.
      "Pat\u061C", // Arabic letter mark
      "Pat\u{E0041}", // tag character
      "Pa\u2062t", // invisible operator
      "Pa\u206At", // deprecated format character
      "Pa\uFFF9t", // interlinear annotation
      "Pa\u180Et", // Mongolian vowel separator
    ]) {
      expect(checkBooker({ ...good, name: bad }), JSON.stringify(bad)).toEqual({
        ok: false,
        errors: { name: "Remove the hidden or control characters." },
      });
      expect(checkBooker({ ...good, athlete: bad }), JSON.stringify(bad)).toEqual({
        ok: false,
        errors: { athlete: "Remove the hidden or control characters." },
      });
    }
    // Tabs and new lines are whitespace: collapsed to one space, not refused.
    const spaced = checkBooker({ ...good, name: "Pat\t\nParent" });
    expect(spaced.ok && spaced.value.name).toBe("Pat Parent");
    // U+FEFF is whitespace to JavaScript: at the ends trim() removes it, inside it is collapsed to a
    // space by clean(), so it is never stored or checked against HIDDEN.
    const bom = checkBooker({ ...good, name: "\uFEFFPat\uFEFF" });
    expect(bom.ok && bom.value.name).toBe("Pat");
  });

  it("the email pattern is strict", () => {
    for (const ok of ["a@b.co", "first.last+tag@sub.example.org", "o'brien@example.ie"])
      expect(checkBooker({ ...good, email: ok }).ok, ok).toBe(true);
    for (const bad of [
      "a..b@c.co",
      "a@b..co",
      ".a@b.co",
      "a.@b.co",
      "a@.b.co",
      "a@b.co.",
      "a@bco",
      "a@@b.co",
      "a@b@c.co",
      "a b@c.co",
      "<a>@b.co",
      '"a"@b.co',
      "a(b)@c.co",
      "a,b@c.co",
      "a;b@c.co",
      "a:b@c.co",
      "a[b]@c.co",
      "a\\b@c.co",
      "a@b.co\u200B",
      "a\u202E@b.co",
    ])
      expect(checkBooker({ ...good, email: bad }).ok, JSON.stringify(bad)).toBe(false);
  });
});

describe("echo", () => {
  it("cuts long values and never echoes the honeypot", () => {
    const e = echo({
      name: "x".repeat(500),
      email: "y".repeat(500),
      phone: "1".repeat(500),
      athlete: "z".repeat(500),
      website: "spam",
    });
    expect(e.name).toHaveLength(90);
    expect(e.email).toHaveLength(264);
    expect(e.phone).toHaveLength(50);
    expect(e.athlete).toHaveLength(50);
    expect(e.website).toBe("");
  });
});
