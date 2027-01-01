// Copyright 1822 LACROSSE LLC
// P3, P4: showing instants to a booker. The fast path (Intl twice per local day) must agree with
// asking Intl for every instant, including on DST change days.
import { describe, expect, it } from "vitest";
import {
  describeAll,
  describeInstant,
  isDate,
  longWhen,
  monthDay,
  utcMidnight,
  zoneAt,
} from "../../../src/domain/time.ts";

const NY = "America/New_York";
const at = (iso: string) => Date.parse(iso) / 1000;

describe("describeInstant", () => {
  it("gives the local date, day heading, wall time and abbreviation", () => {
    expect(describeInstant(at("2030-01-07T13:00:00Z"), NY)).toEqual({
      startAt: at("2030-01-07T13:00:00Z"),
      date: "2030-01-07",
      day: "Monday, January 7",
      time: "8:00 AM",
      abbr: "EST",
    });
    expect(describeInstant(at("2030-07-01T04:15:00Z"), NY)).toMatchObject({
      date: "2030-07-01",
      time: "12:15 AM",
      abbr: "EDT",
    });
    expect(describeInstant(at("2030-07-01T16:45:00Z"), NY).time).toBe("12:45 PM");
    expect(describeInstant(at("2030-07-01T23:59:00Z"), NY).time).toBe("7:59 PM");
  });

  it("names zones without an en-US abbreviation by their offset", () => {
    expect(describeInstant(at("2030-01-07T03:30:00Z"), "Asia/Kolkata")).toMatchObject({
      date: "2030-01-07",
      time: "9:00 AM",
      abbr: "GMT+5:30",
    });
  });

  it("keeps working past the formatter cache size (64 zones)", () => {
    const zones = Intl.supportedValuesOf("timeZone").slice(0, 80);
    for (const z of zones) expect(zoneAt(0, z).abbr.length).toBeGreaterThan(0);
    expect(describeInstant(at("2030-01-07T13:00:00Z"), NY).abbr).toBe("EST");
  });

  it("reads an unknown zone as UTC", () => {
    expect(zoneAt(0, "Mars/Olympus")).toEqual({ offset: 0, abbr: "UTC" });
    expect(describeInstant(at("2030-01-07T13:00:00Z"), "Mars/Olympus")).toMatchObject({
      time: "1:00 PM",
      abbr: "UTC",
    });
  });
});

describe("describeAll", () => {
  it("matches describeInstant for 14 days of 40 starts, across the spring and fall changes", () => {
    for (const first of ["2030-03-03", "2030-10-27"]) {
      const starts: number[] = [];
      for (let d = 0; d < 14; d++)
        for (let k = 0; k < 40; k++)
          starts.push(utcMidnight(first) + d * 86_400 + 5 * 3600 + k * 900);
      expect(describeAll(starts, NY)).toEqual(starts.map((t) => describeInstant(t, NY)));
    }
  });

  it("describes a change day start by start", () => {
    // 2030-03-10: 01:45 EST, then 03:00 EDT (02:00 to 03:00 does not exist).
    const starts = [at("2030-03-10T06:45:00Z"), at("2030-03-10T07:00:00Z")];
    expect(describeAll(starts, NY).map((d) => `${d.date} ${d.time} ${d.abbr}`)).toEqual([
      "2030-03-10 1:45 AM EST",
      "2030-03-10 3:00 AM EDT",
    ]);
  });

  it("handles one start and none", () => {
    expect(describeAll([], NY)).toEqual([]);
    expect(describeAll([at("2030-01-07T13:00:00Z")], NY)).toHaveLength(1);
  });
});

describe("dates", () => {
  it("isDate accepts real dates only", () => {
    expect(isDate("2030-01-07")).toBe(true);
    expect(isDate("2028-02-29")).toBe(true);
    for (const bad of ["2030-02-29", "2030-13-01", "2030-00-10", "2030-04-31", "2030-1-7", "", "x"])
      expect(isDate(bad), bad).toBe(false);
  });

  it("utcMidnight, monthDay and longWhen", () => {
    expect(utcMidnight("2030-01-07")).toBe(at("2030-01-07T00:00:00Z"));
    expect(monthDay("2030-12-31")).toBe("December 31");
    expect(longWhen(at("2030-01-07T13:00:00Z"), NY)).toBe("Monday, January 7, 2030, 8:00 AM EST");
  });
});
