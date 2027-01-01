// Copyright 1822 LACROSSE LLC
// WP5 input rules: AC-5.2 (the domain half) and AC-5.3.
import { describe, expect, it } from "vitest";
import {
  activationBlock,
  addDays,
  checkDate,
  checkLocation,
  checkOverride,
  checkPrice,
  checkRule,
  checkSessionSlug,
  checkSessionType,
  checkTime,
  clipValues,
  type Input,
  localDate,
  PAID_REASON,
  zoneLabel,
} from "../../../src/domain/session-setup.ts";

const NOW = Date.UTC(2030, 0, 7, 12) / 1000;

const SESSION: Input = {
  name: "Private lesson",
  slug: "private",
  minutes: "60",
  price: "0",
  capacity: "1",
  location_id: "",
  buffer_before_min: "0",
  buffer_after_min: "0",
  min_notice_hours: "12",
  max_days_ahead: "60",
};

const errorsOf = (r: { ok: boolean; errors?: object }) => Object.keys(r.errors ?? {}).sort();
const session = (over: Input) => checkSessionType({ ...SESSION, ...over });

describe("AC-5.3: session type numbers", () => {
  it.each<[string, string[], string[]]>([
    ["minutes", ["15", "30", "480"], ["0", "14", "16", "495", "-15", "1.5", "15a", ""]],
    ["capacity", ["1", "100"], ["0", "101", "1.5", ""]],
    [
      "price",
      ["0", "25", "25.5", "25.00", "0.01", "1000"],
      ["1000.01", "-1", "$25", "1,000", "25.005", ""],
    ],
    ["buffer_before_min", ["0", "5", "120"], ["1", "121", "125", ""]],
    ["buffer_after_min", ["0", "120"], ["7", "125"]],
    ["min_notice_hours", ["0", "720"], ["721", "-1"]],
    ["max_days_ahead", ["1", "365"], ["0", "366"]],
  ])("%s accepts its range and refuses the rest", (field, good, bad) => {
    for (const v of good) expect(session({ [field]: v }).ok, `${field}=${v}`).toBe(true);
    for (const v of bad) {
      expect(errorsOf(session({ [field]: v })), `${field}=${v}`).toEqual([field]);
    }
  });

  it("turns dollars into integer cents, 0 to 100000", () => {
    expect(checkPrice("25")).toEqual({ ok: true, value: 2500 });
    expect(checkPrice("25.5")).toEqual({ ok: true, value: 2550 });
    expect(checkPrice(" 0.29 ")).toEqual({ ok: true, value: 29 });
    expect(checkPrice("1000.00")).toEqual({ ok: true, value: 100_000 });
    expect(checkPrice("1000.01").ok).toBe(false);
  });

  it("reports every bad field at once; missing fields are errors too", () => {
    expect(errorsOf(checkSessionType({}))).toEqual(
      [
        "name",
        "slug",
        "minutes",
        "price",
        "capacity",
        "buffer_before_min",
        "buffer_after_min",
        "min_notice_hours",
        "max_days_ahead",
      ].sort(),
    );
  });

  it("returns typed values", () => {
    const r = session({ name: "  Group   clinic ", price: "12.50", location_id: "abc" });
    expect(r).toMatchObject({
      ok: true,
      value: { name: "Group clinic", price: 1250, minutes: 60, location_id: "abc" },
    });
    expect(session({})).toMatchObject({ value: { location_id: null } });
  });
});

describe("names, slugs and locations", () => {
  it("a name is 1 to 80 characters with no hidden characters", () => {
    expect(session({ name: "n".repeat(80) }).ok).toBe(true);
    for (const name of ["", "   ", "n".repeat(81), "a\u202eb", "a\u200bb", "a\u0000b"]) {
      expect(errorsOf(session({ name })), JSON.stringify(name)).toEqual(["name"]);
    }
  });

  it("a session link name is 1 to 40 of a-z, 0-9 and inner hyphens", () => {
    for (const s of ["a", "ab-cd", "a--b", "9", "x".repeat(40)]) {
      expect(checkSessionSlug(s).ok, s).toBe(true);
    }
    expect(checkSessionSlug(" Private ")).toEqual({ ok: true, value: "private" });
    for (const s of ["", "-a", "a-", "a b", "a_b", "é", "x".repeat(41)]) {
      expect(checkSessionSlug(s).ok, s).toBe(false);
    }
  });

  it("a location needs a name; the address is optional, at most 200", () => {
    expect(checkLocation({ name: "Field" })).toEqual({
      ok: true,
      value: { name: "Field", address: null },
    });
    expect(checkLocation({ name: "Field", address: "a".repeat(200) }).ok).toBe(true);
    expect(errorsOf(checkLocation({ address: "a".repeat(201) }))).toEqual(["address", "name"]);
    expect(errorsOf(checkLocation({ name: "F", address: "a\u202e" }))).toEqual(["address"]);
    expect(errorsOf(checkLocation({}))).toEqual(["name"]);
  });
});

describe("AC-5.3: hours", () => {
  const RULE: Input = { weekday: "1", start: "16:00", end: "20:00", tz: "", valid_from: "" };
  const rule = (over: Input) => checkRule({ ...RULE, ...over }, "America/Chicago", NOW);

  it("defaults the time zone to the organization's and leaves the dates open", () => {
    expect(rule({})).toEqual({
      ok: true,
      value: {
        weekday: 1,
        start: "16:00",
        end: "20:00",
        tz: "America/Chicago",
        valid_from: null,
        valid_to: null,
      },
    });
    expect(rule({ tz: "america/new_york" })).toMatchObject({ value: { tz: "America/New_York" } });
  });

  it("start must be before end, on the same day", () => {
    expect(errorsOf(rule({ start: "20:00", end: "16:00" }))).toEqual(["end"]);
    expect(errorsOf(rule({ start: "16:00", end: "16:00" }))).toEqual(["end"]);
    expect(rule({ start: "00:00", end: "23:59" }).ok).toBe(true);
    expect(errorsOf(rule({ end: "24:00" }))).toEqual(["end"]);
    expect(errorsOf(rule({ start: "9:00" }))).toEqual(["start"]);
    expect(errorsOf(rule({ start: "" }))).toEqual(["start"]);
    expect(checkTime("12:60").ok).toBe(false);
  });

  it("checks weekday, zone and dates", () => {
    expect(errorsOf(rule({ weekday: "7" }))).toEqual(["weekday"]);
    expect(errorsOf(rule({ weekday: "" }))).toEqual(["weekday"]);
    expect(errorsOf(rule({ tz: "Mars/Olympus" }))).toEqual(["tz"]);
    expect(errorsOf(rule({ valid_from: "2030-02-30" }))).toEqual(["valid_from"]);
    expect(errorsOf(rule({ valid_to: "tomorrow" }))).toEqual(["valid_to"]);
    expect(errorsOf(rule({ valid_from: "2030-03-02", valid_to: "2030-03-01" }))).toEqual([
      "valid_to",
    ]);
    expect(rule({ valid_from: "2030-03-01", valid_to: "2030-03-01" }).ok).toBe(true);
    // A last day before today would make a rule that is never listed.
    expect(errorsOf(rule({ valid_to: "2030-01-06" }))).toEqual(["valid_to"]);
    expect(rule({ valid_to: "2030-01-07" }).ok).toBe(true);
    expect(errorsOf(checkRule({}, "UTC", NOW))).toEqual(["end", "start", "weekday"]);
  });

  it("an override needs a real date, a time range and a kind", () => {
    const o: Input = { date: "2030-01-08", start: "09:00", end: "12:00", kind: "closed" };
    expect(checkOverride(o)).toEqual({ ok: true, value: o });
    expect(checkOverride({ ...o, kind: "open" }).ok).toBe(true);
    expect(errorsOf(checkOverride({ ...o, kind: "busy" }))).toEqual(["kind"]);
    expect(errorsOf(checkOverride({ ...o, end: "08:00" }))).toEqual(["end"]);
    expect(errorsOf(checkOverride({}))).toEqual(["date", "end", "kind", "start"]);
    for (const d of ["2030-13-01", "2030-02-29", "30-01-01", "0000-01-01", ""]) {
      expect(checkDate(d).ok, d).toBe(false);
    }
    expect(checkDate("2028-02-29").ok).toBe(true);
  });
});

describe("dates, zone labels and echo", () => {
  it("gives the calendar date in a zone", () => {
    const at = Date.UTC(2030, 0, 7, 2) / 1000;
    expect(localDate(at, "UTC")).toBe("2030-01-07");
    expect(localDate(at, "America/New_York")).toBe("2030-01-06");
    expect(addDays("2030-01-01", -1)).toBe("2029-12-31");
    expect(addDays("2030-02-28", 1)).toBe("2030-03-01");
  });

  it("keeps working past its formatter cache (64 zones)", () => {
    const at = Date.UTC(2030, 0, 7, 2) / 1000;
    for (const z of Intl.supportedValuesOf("timeZone").slice(0, 80))
      expect(localDate(at, z)).toMatch(/^2030-01-0[67]$/);
    expect(localDate(at, "America/New_York")).toBe("2030-01-06");
  });

  it("P4: abbreviations, in force on a date or generic", () => {
    expect(zoneLabel("America/New_York", "2030-01-08")).toBe("EST");
    expect(zoneLabel("America/New_York", "2030-07-08")).toBe("EDT");
    expect(zoneLabel("America/New_York")).toBe("ET");
  });

  it("clips echoed values", () => {
    const v = clipValues({ name: "n".repeat(50_000), address: "a".repeat(50_000) });
    expect(v.name).toHaveLength(160);
    expect(v.address).toHaveLength(400);
  });
});

describe("AC-5.2: paid types need Stripe charges", () => {
  it("only a paid type with charges off is blocked, with the reason", () => {
    expect(activationBlock(0, false)).toBeNull();
    expect(activationBlock(0, true)).toBeNull();
    expect(activationBlock(2500, true)).toBeNull();
    expect(activationBlock(1, false)).toBe(PAID_REASON);
  });
});
