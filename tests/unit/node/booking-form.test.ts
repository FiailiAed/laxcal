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
