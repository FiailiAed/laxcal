// Copyright 1822 LACROSSE LLC
// WP6 fixed tests for the availability engine (PLAN 8.1, AC-6.3) and the definitions written at the
// top of src/domain/availability.ts. Expected instants are written out in UTC by hand.
import { describe, expect, it } from "vitest";
import {
  type AvailabilityInput,
  availability,
  MAX_SPAN_DAYS,
  type Occurrence,
  type Override,
  type Rule,
} from "../../../src/domain/availability.ts";

/** Unix seconds for a UTC date and time (month is 1-based here). */
const utc = (y: number, mo: number, d: number, h = 0, mi = 0) =>
  Date.UTC(y, mo - 1, d, h, mi) / 1000;
const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 16);

function daily(
  startLocal: string,
  endLocal: string,
  tz: string,
  extra: Partial<Rule> = {},
): Rule[] {
  return [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
    weekday,
    startLocal,
    endLocal,
    tz,
    validFrom: null,
    validTo: null,
    ...extra,
  }));
}

function input(
  over: Partial<AvailabilityInput> & Pick<AvailabilityInput, "rangeStart" | "rangeEnd">,
) {
  return {
    rules: [],
    overrides: [],
    busy: [],
    occurrences: [],
    now: utc(2027, 1, 1),
    orgTz: "America/New_York",
    ...over,
    sessionType: {
      id: "st",
      minutes: 60,
      capacity: 1,
      bufferBeforeMin: 0,
      bufferAfterMin: 0,
      minNoticeHours: 0,
      maxDaysAhead: 365,
      ...over.sessionType,
    },
  } satisfies AvailabilityInput;
}

const starts = (i: AvailabilityInput) => availability(i).map((s) => iso(s.startAt));

function localTime(t: number, tz: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).format(t * 1000);
}

function occ(o: Partial<Occurrence> & Pick<Occurrence, "startAt" | "endAt">): Occurrence {
  return {
    sessionTypeId: "other",
    capacity: 1,
    liveSeats: 1,
    bufferBeforeMin: 0,
    bufferAfterMin: 0,
    ...o,
  };
}

describe("AC-6.3: a 16:00 rule yields 16:00 local on both sides of a change", () => {
  // 2027 US changes: spring forward Sunday 14 March, fall back Sunday 7 November.
  it("America/New_York, spring forward 2027-03-14", () => {
    const i = input({
      rules: daily("16:00", "17:00", "America/New_York"),
      rangeStart: utc(2027, 3, 13),
      rangeEnd: utc(2027, 3, 16),
    });
    expect(starts(i)).toEqual(["2027-03-13T21:00", "2027-03-14T20:00", "2027-03-15T20:00"]);
    for (const s of availability(i)) expect(localTime(s.startAt, "America/New_York")).toBe("16:00");
  });

  it("America/New_York, fall back 2027-11-07", () => {
    const i = input({
      rules: daily("16:00", "17:00", "America/New_York"),
      rangeStart: utc(2027, 11, 6),
      rangeEnd: utc(2027, 11, 9),
    });
    expect(starts(i)).toEqual(["2027-11-06T20:00", "2027-11-07T21:00", "2027-11-08T21:00"]);
    for (const s of availability(i)) expect(localTime(s.startAt, "America/New_York")).toBe("16:00");
  });

  it("America/Phoenix has no change: 23:00 UTC across both US change dates", () => {
    for (const [d, m] of [
      [13, 3],
      [6, 11],
    ] as const) {
      const i = input({
        orgTz: "America/Phoenix",
        rules: daily("16:00", "17:00", "America/Phoenix"),
        rangeStart: utc(2027, m, d, 7),
        rangeEnd: utc(2027, m, d + 3, 7),
      });
      const got = availability(i);
      expect(got.map((s) => iso(s.startAt))).toEqual([
        iso(utc(2027, m, d, 23)),
        iso(utc(2027, m, d + 1, 23)),
        iso(utc(2027, m, d + 2, 23)),
      ]);
      for (const s of got) expect(localTime(s.startAt, "America/Phoenix")).toBe("16:00");
    }
  });
});

describe("DST window edges and grid starts (8.1 step 3)", () => {
  const ny = (startLocal: string, endLocal: string, minutes: number, day: [number, number]) =>
    input({
      rules: daily(startLocal, endLocal, "America/New_York"),
      sessionType: { minutes } as AvailabilityInput["sessionType"],
      rangeStart: utc(2027, day[0], day[1], 4),
      rangeEnd: utc(2027, day[0], day[1] + 1, 4),
    });

  it("spring forward, 01:00-04:00: 02:xx does not exist, so 01:00-01:45 EST then 03:00-03:45 EDT", () => {
    expect(starts(ny("01:00", "04:00", 15, [3, 14]))).toEqual([
      "2027-03-14T06:00",
      "2027-03-14T06:15",
      "2027-03-14T06:30",
      "2027-03-14T06:45",
      "2027-03-14T07:00",
      "2027-03-14T07:15",
      "2027-03-14T07:30",
      "2027-03-14T07:45",
    ]);
    // Two real hours: a 60 minute session can start up to 03:00 EDT and may run across the change.
    expect(starts(ny("01:00", "04:00", 60, [3, 14]))).toEqual([
      "2027-03-14T06:00",
      "2027-03-14T06:15",
      "2027-03-14T06:30",
      "2027-03-14T06:45",
      "2027-03-14T07:00",
    ]);
  });

  it("fall back, 01:00-04:00: 01:00-01:45 EDT offered, the repeated 01:00-01:45 EST skipped", () => {
    expect(starts(ny("01:00", "04:00", 15, [11, 7]))).toEqual([
      "2027-11-07T05:00",
      "2027-11-07T05:15",
      "2027-11-07T05:30",
      "2027-11-07T05:45",
      "2027-11-07T07:00",
      "2027-11-07T07:15",
      "2027-11-07T07:30",
      "2027-11-07T07:45",
      "2027-11-07T08:00",
      "2027-11-07T08:15",
      "2027-11-07T08:30",
      "2027-11-07T08:45",
    ]);
    // Four real hours: a 120 minute session may start at 01:45 EDT and run across the repeated
    // hour.
    expect(starts(ny("01:00", "04:00", 120, [11, 7]))).toEqual([
      "2027-11-07T05:00",
      "2027-11-07T05:15",
      "2027-11-07T05:30",
      "2027-11-07T05:45",
      "2027-11-07T07:00",
    ]);
  });

  it("an edge inside the spring gap maps to the instant of the change", () => {
    expect(starts(ny("02:30", "04:00", 15, [3, 14]))).toEqual([
      "2027-03-14T07:00",
      "2027-03-14T07:15",
      "2027-03-14T07:30",
      "2027-03-14T07:45",
    ]);
    expect(starts(ny("00:00", "02:30", 60, [3, 14])).at(-1)).toBe("2027-03-14T06:00");
  });

  it("a window wholly inside the spring gap is empty", () => {
    expect(starts(ny("02:00", "03:00", 15, [3, 14]))).toEqual([]);
  });

  it("an edge that occurs twice uses its first occurrence", () => {
    // End 01:30 is 01:30 EDT (05:30Z), not 01:30 EST.
    expect(starts(ny("00:00", "01:30", 30, [11, 7]))).toEqual([
      "2027-11-07T04:00",
      "2027-11-07T04:15",
      "2027-11-07T04:30",
      "2027-11-07T04:45",
      "2027-11-07T05:00",
    ]);
    // Start 01:30 is 01:30 EDT (05:30Z); the repeated 01:00-01:45 EST is skipped.
    expect(starts(ny("01:30", "03:00", 15, [11, 7]))).toEqual([
      "2027-11-07T05:30",
      "2027-11-07T05:45",
      "2027-11-07T07:00",
      "2027-11-07T07:15",
      "2027-11-07T07:30",
      "2027-11-07T07:45",
    ]);
  });

  it("Australia/Lord_Howe's 30 minute spring change: 02:00-02:29 is skipped, grid stays on quarter hours", () => {
    const tz = "Australia/Lord_Howe";
    const got = availability(
      input({
        orgTz: tz,
        rules: daily("01:00", "04:00", tz),
        sessionType: { minutes: 15 } as AvailabilityInput["sessionType"],
        // 2027-10-03 local is 2027-10-02 13:30Z (+10:30) to 2027-10-03 13:00Z (+11:00).
        rangeStart: utc(2027, 10, 2, 13, 30),
        rangeEnd: utc(2027, 10, 3, 13),
      }),
    );
    expect(got.map((s) => localTime(s.startAt, tz))).toEqual([
      "01:00",
      "01:15",
      "01:30",
      "01:45",
      "02:30",
      "02:45",
      "03:00",
      "03:15",
      "03:30",
      "03:45",
    ]);
  });
});

describe("grid (8.1 step 4)", () => {
  it("zones with :45 and :30 offsets get local quarter hours", () => {
    for (const [tz, first] of [
      ["Asia/Kathmandu", "2027-06-15T03:15"],
      ["Asia/Kolkata", "2027-06-15T03:30"],
      ["Pacific/Chatham", "2027-06-14T20:15"],
    ] as const) {
      const got = availability(
        input({
          orgTz: tz,
          rules: daily("09:00", "10:00", tz),
          sessionType: { minutes: 15 } as AvailabilityInput["sessionType"],
          rangeStart: utc(2027, 6, 14, 12),
          rangeEnd: utc(2027, 6, 15, 12),
        }),
      );
      expect(got.map((s) => localTime(s.startAt, tz))).toEqual([
        "09:00",
        "09:15",
        "09:30",
        "09:45",
      ]);
      expect(iso(got[0]?.startAt ?? 0)).toBe(first);
    }
  });

  it("a window edge off the quarter hour rounds starts up; the session must fit before the end", () => {
    const i = input({
      rules: daily("09:10", "10:20", "America/New_York"),
      rangeStart: utc(2027, 6, 15, 4),
      rangeEnd: utc(2027, 6, 16, 4),
    });
    expect(starts(i)).toEqual(["2027-06-15T13:15"]);
  });

  it("windows that meet at midnight merge, and 24:00 is the end of the day", () => {
    // 2027-06-14 is a Monday.
    const rules: Rule[] = [
      {
        weekday: 1,
        startLocal: "22:00",
        endLocal: "24:00",
        tz: "America/New_York",
        validFrom: null,
        validTo: null,
      },
      {
        weekday: 2,
        startLocal: "00:00",
        endLocal: "02:00",
        tz: "America/New_York",
        validFrom: null,
        validTo: null,
      },
    ];
    const i = input({
      rules,
      sessionType: { minutes: 240 } as AvailabilityInput["sessionType"],
      rangeStart: utc(2027, 6, 14, 4),
      rangeEnd: utc(2027, 6, 15, 4),
    });
    expect(starts(i)).toEqual(["2027-06-15T02:00"]);
  });

  it("fresh starts have seatsLeft equal to the session type's capacity", () => {
    const got = availability(
      input({
        rules: daily("09:00", "10:00", "America/New_York"),
        sessionType: { capacity: 6 } as AvailabilityInput["sessionType"],
        rangeStart: utc(2027, 6, 15, 4),
        rangeEnd: utc(2027, 6, 16, 4),
      }),
    );
    expect(got).toEqual([{ startAt: utc(2027, 6, 15, 13), seatsLeft: 6 }]);
  });
});

describe("rules, zones and overrides (8.1 steps 1-3, DM1, D26)", () => {
  const day = { rangeStart: utc(2027, 6, 15, 4), rangeEnd: utc(2027, 6, 16, 4) }; // Tue in NY

  it("validFrom and validTo are inclusive local dates in the rule's zone", () => {
    const got = starts(
      input({
        rules: daily("09:00", "10:00", "America/New_York", {
          validFrom: "2027-06-15",
          validTo: "2027-06-16",
        }),
        rangeStart: utc(2027, 6, 13, 4),
        rangeEnd: utc(2027, 6, 19, 4),
      }),
    );
    expect(got).toEqual(["2027-06-15T13:00", "2027-06-16T13:00"]);
  });

  it("a rule only applies on its weekday", () => {
    const rules: Rule[] = [
      {
        weekday: 3,
        startLocal: "09:00",
        endLocal: "10:00",
        tz: "America/New_York",
        validFrom: null,
        validTo: null,
      },
    ];
    expect(
      starts(input({ rules, rangeStart: utc(2027, 6, 13, 4), rangeEnd: utc(2027, 6, 20, 4) })),
    ).toEqual(["2027-06-16T13:00"]);
  });

  it("overrides use the org's zone even when the rule uses another zone", () => {
    // Rule: Los Angeles 09:00-17:00 PDT = 16:00Z-24:00Z. Closed: New York 12:00-14:00 EDT =
    // 16:00Z-18:00Z.
    const got = availability(
      input({
        ...day,
        rangeEnd: utc(2027, 6, 16, 7),
        rules: daily("09:00", "17:00", "America/Los_Angeles"),
        overrides: [
          { localDate: "2027-06-15", startLocal: "12:00", endLocal: "14:00", kind: "closed" },
        ],
      }),
    );
    expect(got.length).toBe(21);
    expect(iso(got[0]?.startAt ?? 0)).toBe("2027-06-15T18:00");
    expect(iso(got.at(-1)?.startAt ?? 0)).toBe("2027-06-15T23:00");
  });

  it("an open override adds time on a day with no rule, in the org's zone", () => {
    const got = starts(
      input({
        ...day,
        overrides: [
          { localDate: "2027-06-15", startLocal: "08:00", endLocal: "09:00", kind: "open" },
        ],
      }),
    );
    expect(got).toEqual(["2027-06-15T12:00"]);
  });

  it("an open override joins a rule window, so a session can span both", () => {
    const got = starts(
      input({
        ...day,
        rules: daily("09:00", "10:00", "America/New_York"),
        overrides: [
          { localDate: "2027-06-15", startLocal: "10:00", endLocal: "10:30", kind: "open" },
        ],
        sessionType: { minutes: 90 } as AvailabilityInput["sessionType"],
      }),
    );
    expect(got).toEqual(["2027-06-15T13:00"]);
  });

  it("closed wins where an open and a closed override overlap, in either input order", () => {
    const overrides: Override[] = [
      { localDate: "2027-06-15", startLocal: "08:00", endLocal: "11:00", kind: "open" },
      { localDate: "2027-06-15", startLocal: "09:00", endLocal: "10:00", kind: "closed" },
    ];
    const a = starts(input({ ...day, overrides }));
    const b = starts(input({ ...day, overrides: [...overrides].reverse() }));
    expect(a).toEqual(["2027-06-15T12:00", "2027-06-15T14:00"]);
    expect(b).toEqual(a);
  });

  it("a closed override cuts the middle of a rule window", () => {
    const got = starts(
      input({
        ...day,
        rules: daily("09:00", "12:00", "America/New_York"),
        overrides: [
          { localDate: "2027-06-15", startLocal: "10:00", endLocal: "10:30", kind: "closed" },
        ],
      }),
    );
    expect(got).toEqual([
      "2027-06-15T13:00",
      "2027-06-15T14:30",
      "2027-06-15T14:45",
      "2027-06-15T15:00",
    ]);
  });
});

describe("notice and horizon (8.1 step 5): both bounds inclusive", () => {
  const rules = daily("00:00", "24:00", "America/New_York");
  const now = utc(2027, 6, 15, 12);

  it("a start exactly at now + minNoticeHours is kept; one grid step earlier is not", () => {
    const got = availability(
      input({
        rules,
        now,
        sessionType: { minutes: 15, minNoticeHours: 2 } as AvailabilityInput["sessionType"],
        rangeStart: now - 86_400,
        rangeEnd: now + 86_400,
      }),
    );
    expect(got[0]?.startAt).toBe(now + 2 * 3600);
  });

  it("notice that is not on the grid rounds the first start up", () => {
    const got = availability(
      input({
        rules,
        now: now + 1,
        sessionType: { minutes: 15, minNoticeHours: 0 } as AvailabilityInput["sessionType"],
        rangeStart: now - 86_400,
        rangeEnd: now + 86_400,
      }),
    );
    expect(got[0]?.startAt).toBe(now + 900);
  });

  it("a start exactly at now + maxDaysAhead days is kept; one grid step later is not", () => {
    const got = availability(
      input({
        rules,
        now,
        sessionType: { minutes: 15, maxDaysAhead: 1 } as AvailabilityInput["sessionType"],
        rangeStart: now,
        rangeEnd: now + 3 * 86_400,
      }),
    );
    expect(got.at(-1)?.startAt).toBe(now + 86_400);
  });

  it("only starts in [rangeStart, rangeEnd) are returned", () => {
    const got = availability(
      input({
        rules,
        sessionType: { minutes: 15 } as AvailabilityInput["sessionType"],
        rangeStart: now,
        rangeEnd: now + 3600,
      }),
    );
    expect(got[0]?.startAt).toBe(now);
    expect(got.at(-1)?.startAt).toBe(now + 2700);
  });
});

describe("conflicts (8.1 step 6)", () => {
  const day = {
    rules: daily("09:00", "12:00", "America/New_York"),
    rangeStart: utc(2027, 6, 15, 4),
    rangeEnd: utc(2027, 6, 16, 4),
  };
  const at = (h: number, m = 0) => utc(2027, 6, 15, h, m); // UTC; 13:00Z is 09:00 EDT

  it("busy intervals that only touch a claim interval do not conflict", () => {
    const got = starts(
      input({
        ...day,
        busy: [
          { startAt: at(12), endAt: at(14) },
          { startAt: at(15), endAt: at(18) },
        ],
      }),
    );
    expect(got).toEqual(["2027-06-15T14:00"]);
  });

  it("one second of overlap conflicts", () => {
    const got = starts(
      input({
        ...day,
        busy: [
          { startAt: at(12), endAt: at(14) + 1 },
          { startAt: at(15) - 1, endAt: at(18) },
        ],
      }),
    );
    expect(got).toEqual([]);
  });

  it("buffers extend the claim interval beyond the session", () => {
    const busy = [{ startAt: at(12), endAt: at(13) }];
    const before = starts(
      input({
        ...day,
        busy,
        sessionType: { bufferBeforeMin: 10 } as AvailabilityInput["sessionType"],
      }),
    );
    expect(before[0]).toBe("2027-06-15T13:15");
    const after = starts(
      input({
        ...day,
        busy: [{ startAt: at(16), endAt: at(17) }],
        sessionType: { bufferAfterMin: 5 } as AvailabilityInput["sessionType"],
      }),
    );
    expect(after.at(-1)).toBe("2027-06-15T14:45");
  });

  it("empty and inverted busy intervals are ignored", () => {
    const got = starts(
      input({
        ...day,
        busy: [
          { startAt: at(14), endAt: at(14) },
          { startAt: at(15), endAt: at(13) },
        ],
      }),
    );
    expect(got.length).toBe(9);
  });

  it("cells of a live occurrence of another session type block; touching cells do not", () => {
    const occurrences = [occ({ startAt: at(14), endAt: at(15) })];
    expect(starts(input({ ...day, occurrences }))).toEqual([
      "2027-06-15T13:00",
      "2027-06-15T15:00",
    ]);
  });

  it("an occurrence with no live seats claims nothing", () => {
    const occurrences = [occ({ startAt: at(14), endAt: at(15), liveSeats: 0 })];
    expect(starts(input({ ...day, occurrences })).length).toBe(9);
  });

  it("an occurrence's buffers widen its cells to whole quarter hours", () => {
    // 10:00-11:00 EDT plus 5 minutes after covers cells to 11:15 EDT (15:15Z).
    const occurrences = [occ({ startAt: at(14), endAt: at(15), bufferAfterMin: 5 })];
    expect(starts(input({ ...day, occurrences }))).toEqual(["2027-06-15T13:00"]);
    const later = starts(
      input({ ...day, rules: daily("09:00", "13:00", "America/New_York"), occurrences }),
    );
    expect(later).toEqual([
      "2027-06-15T13:00",
      "2027-06-15T15:15",
      "2027-06-15T15:30",
      "2027-06-15T15:45",
      "2027-06-15T16:00",
    ]);
  });

  it("the candidate's own buffers widen its cells too", () => {
    const occurrences = [occ({ startAt: at(15), endAt: at(16) })];
    // Without a buffer, 14:00Z (ends 15:00Z) touches the occurrence and is offered.
    expect(starts(input({ ...day, occurrences })).at(-1)).toBe("2027-06-15T14:00");
    // With 5 minutes after, 14:00Z claims to 15:05Z, which covers the occurrence's 15:00Z cell.
    const got = starts(
      input({
        ...day,
        occurrences,
        sessionType: { bufferAfterMin: 5 } as AvailabilityInput["sessionType"],
      }),
    );
    expect(got).toEqual([
      "2027-06-15T13:00",
      "2027-06-15T13:15",
      "2027-06-15T13:30",
      "2027-06-15T13:45",
    ]);
  });

  it("a live occurrence of the same type at another start blocks; at the same start it does not", () => {
    const occurrences = [occ({ sessionTypeId: "st", startAt: at(14), endAt: at(15), capacity: 3 })];
    expect(availability(input({ ...day, occurrences }))).toEqual([
      { startAt: at(13), seatsLeft: 1 },
      { startAt: at(14), seatsLeft: 2 },
      { startAt: at(15), seatsLeft: 1 },
    ]);
  });

  it("cells claimed by two different occurrences (an I1 breach) block every candidate", () => {
    const occurrences = [
      occ({ sessionTypeId: "st", startAt: at(14), endAt: at(15), capacity: 3 }),
      occ({ startAt: at(14), endAt: at(15) }),
    ];
    const got = availability(input({ ...day, occurrences }));
    // The same-type row is still returned by step 7.
    expect(got).toEqual([
      { startAt: at(13), seatsLeft: 1 },
      { startAt: at(14), seatsLeft: 2 },
      { startAt: at(15), seatsLeft: 1 },
    ]);
  });
});

describe("existing occurrences (8.1 step 7)", () => {
  const range = { rangeStart: utc(2027, 6, 15, 4), rangeEnd: utc(2027, 6, 16, 4) };
  const at = (h: number, m = 0) => utc(2027, 6, 15, h, m);
  const mine = (o: Partial<Occurrence>) =>
    occ({ sessionTypeId: "st", startAt: at(14), endAt: at(15), capacity: 4, ...o });

  it("a live occurrence is returned with no rule and despite a busy interval over it", () => {
    const got = availability(
      input({
        ...range,
        occurrences: [mine({ liveSeats: 1 })],
        busy: [{ startAt: at(14), endAt: at(15) }],
      }),
    );
    expect(got).toEqual([{ startAt: at(14), seatsLeft: 3 }]);
  });

  it("notice, horizon and range still apply to it", () => {
    const occurrences = [mine({ liveSeats: 1 })];
    expect(
      availability(
        input({
          ...range,
          occurrences,
          now: at(13),
          sessionType: { minNoticeHours: 2 } as AvailabilityInput["sessionType"],
        }),
      ),
    ).toEqual([]);
    expect(
      availability(
        input({
          ...range,
          occurrences,
          now: at(14) - 86_400 - 900,
          sessionType: { maxDaysAhead: 1 } as AvailabilityInput["sessionType"],
        }),
      ),
    ).toEqual([]);
    expect(availability(input({ ...range, rangeEnd: at(14), occurrences }))).toEqual([]);
  });

  it("a full occurrence removes that start from the fresh starts", () => {
    const rules = daily("10:00", "11:00", "America/New_York");
    expect(
      availability(input({ ...range, rules, occurrences: [mine({ capacity: 2, liveSeats: 2 })] })),
    ).toEqual([]);
  });

  it("an empty occurrence row at a fresh start gives its own capacity; with no rule it is not offered", () => {
    const rules = daily("10:00", "11:00", "America/New_York");
    expect(
      availability(input({ ...range, rules, occurrences: [mine({ liveSeats: 0, capacity: 2 })] })),
    ).toEqual([{ startAt: at(14), seatsLeft: 2 }]);
    expect(availability(input({ ...range, occurrences: [mine({ liveSeats: 0 })] }))).toEqual([]);
  });

  it("a start that is both fresh and an occurrence is returned once, with the occurrence's seats", () => {
    const rules = daily("10:00", "11:00", "America/New_York");
    expect(availability(input({ ...range, rules, occurrences: [mine({ liveSeats: 3 })] }))).toEqual(
      [{ startAt: at(14), seatsLeft: 1 }],
    );
  });

  it("duplicate rows for one start take the fewest seats, whatever the order", () => {
    const occurrences = [mine({ liveSeats: 1 }), mine({ liveSeats: 0, capacity: 2 })];
    const a = availability(input({ ...range, occurrences }));
    const b = availability(input({ ...range, occurrences: [...occurrences].reverse() }));
    expect(a).toEqual([{ startAt: at(14), seatsLeft: 2 }]);
    expect(b).toEqual(a);
  });
});

describe("degenerate input returns [] or skips the bad item, and never throws (director note 9)", () => {
  const range = { rangeStart: utc(2027, 6, 15, 4), rangeEnd: utc(2027, 6, 16, 4) };
  const rules = daily("09:00", "10:00", "America/New_York");

  it("empty input", () => {
    expect(availability(input(range))).toEqual([]);
  });

  it("rangeEnd <= rangeStart", () => {
    expect(
      availability(input({ rules, rangeStart: range.rangeEnd, rangeEnd: range.rangeEnd })),
    ).toEqual([]);
    expect(
      availability(input({ rules, rangeStart: range.rangeEnd, rangeEnd: range.rangeStart })),
    ).toEqual([]);
  });

  it("non-finite numbers and zero minutes", () => {
    expect(availability(input({ rules, ...range, now: Number.NaN }))).toEqual([]);
    expect(availability(input({ rules, ...range, rangeEnd: Number.POSITIVE_INFINITY }))).toEqual(
      [],
    );
    expect(
      availability(
        input({ rules, ...range, sessionType: { minutes: 0 } as AvailabilityInput["sessionType"] }),
      ),
    ).toEqual([]);
  });

  it("a rule with start >= end, a malformed time or date, or an unknown zone is skipped", () => {
    const bad: Rule[] = [
      ...daily("10:00", "10:00", "America/New_York"),
      ...daily("11:00", "10:00", "America/New_York"),
      ...daily("9:00", "10:00", "America/New_York"),
      ...daily("09:60", "10:00", "America/New_York"),
      ...daily("09:00", "24:30", "America/New_York"),
      ...daily("09:00", "25:00", "America/New_York"),
      ...daily("09:00", "10:00", "Not/A_Zone"),
      ...daily("09:00", "10:00", "America/New_York", { validFrom: "June 1" }),
      ...daily("09:00", "10:00", "America/New_York", { validTo: "2027-13-45" }),
    ];
    expect(availability(input({ rules: bad, ...range }))).toEqual([]);
    expect(starts(input({ rules: [...bad, ...rules], ...range }))).toEqual(["2027-06-15T13:00"]);
  });

  it("a malformed override, or one outside the range, is skipped", () => {
    const overrides: Override[] = [
      { localDate: "2027-06-15", startLocal: "09:00", endLocal: "10:00", kind: "nope" as "open" },
      { localDate: "bad", startLocal: "09:00", endLocal: "10:00", kind: "closed" },
      { localDate: "2027-06-15", startLocal: "10:00", endLocal: "09:00", kind: "closed" },
      { localDate: "2030-01-01", startLocal: "00:00", endLocal: "24:00", kind: "closed" },
    ];
    expect(starts(input({ rules, overrides, ...range }))).toEqual(["2027-06-15T13:00"]);
  });

  it("an unknown org zone offers nothing, since closed overrides cannot be applied", () => {
    expect(availability(input({ rules, ...range, orgTz: "Not/A_Zone" }))).toEqual([]);
  });

  it(`a huge range is cut to ${MAX_SPAN_DAYS} days of starts`, () => {
    const got = availability(
      input({
        rules,
        rangeStart: utc(2027, 1, 1),
        rangeEnd: utc(2037, 1, 1),
        now: utc(2027, 1, 1),
        sessionType: { maxDaysAhead: 100_000 } as AvailabilityInput["sessionType"],
      }),
    );
    expect(got.length).toBeGreaterThan(390);
    expect(got.length).toBeLessThanOrEqual(MAX_SPAN_DAYS);
  });
});

describe("stored claim cells (S3)", () => {
  const day = {
    rules: daily("09:00", "12:00", "America/New_York"),
    rangeStart: utc(2027, 6, 15, 4),
    rangeEnd: utc(2027, 6, 16, 4),
  };
  const at = (h: number, m = 0) => utc(2027, 6, 15, h, m);

  it("without claimedCells, cells come from the occurrence's buffers", () => {
    const occurrences = [occ({ startAt: at(14), endAt: at(15), bufferAfterMin: 5 })];
    expect(starts(input({ ...day, occurrences }))).toEqual(["2027-06-15T13:00"]);
  });

  it("with claimedCells, exactly the stored cells block, whatever the buffers say", () => {
    // Stored at booking time with no buffer: 14:00-14:45Z. Buffers now say 5 minutes after.
    const occurrences = [
      occ({
        startAt: at(14),
        endAt: at(15),
        bufferAfterMin: 5,
        claimedCells: [at(14), at(14, 15), at(14, 30), at(14, 45)],
      }),
    ];
    expect(starts(input({ ...day, occurrences }))).toEqual([
      "2027-06-15T13:00",
      "2027-06-15T15:00",
    ]);
  });

  it("stored cells can block more than the buffers would; off-grid values floor to their cell", () => {
    const occurrences = [occ({ startAt: at(14), endAt: at(15), claimedCells: [at(15, 20)] })];
    // Only the 15:15Z cell is held: 60 minute starts at 14:30Z-15:15Z cover it.
    expect(starts(input({ ...day, occurrences }))).toEqual([
      "2027-06-15T13:00",
      "2027-06-15T13:15",
      "2027-06-15T13:30",
      "2027-06-15T13:45",
      "2027-06-15T14:00",
      "2027-06-15T14:15",
    ]);
  });

  it("an empty claimedCells blocks nothing; a row with no live seats ignores its cells", () => {
    expect(
      starts(
        input({ ...day, occurrences: [occ({ startAt: at(14), endAt: at(15), claimedCells: [] })] }),
      ).length,
    ).toBe(9);
    expect(
      starts(
        input({
          ...day,
          occurrences: [
            occ({ startAt: at(14), endAt: at(15), liveSeats: 0, claimedCells: [at(14)] }),
          ],
        }),
      ).length,
    ).toBe(9);
  });
});

describe("dates that do not exist are refused, not rolled over (S4)", () => {
  // 2027-02-30 would roll over to 2027-03-02 (a Tuesday) if parsed loosely.
  const range = { rangeStart: utc(2027, 3, 1, 5), rangeEnd: utc(2027, 3, 4, 5) };

  it("a rule with such a validFrom or validTo is skipped", () => {
    for (const extra of [
      { validFrom: "2027-02-30" },
      { validTo: "2027-02-30" },
      { validTo: "2027-04-31" },
    ]) {
      expect(
        availability(
          input({ ...range, rules: daily("09:00", "10:00", "America/New_York", extra) }),
        ),
      ).toEqual([]);
    }
    // A real last day still works: 2027-02-28 ends before the range.
    expect(
      starts(
        input({
          ...range,
          rules: daily("09:00", "10:00", "America/New_York", { validFrom: "2027-03-02" }),
        }),
      ),
    ).toEqual(["2027-03-02T14:00", "2027-03-03T14:00"]);
  });

  it("an override with such a localDate is skipped", () => {
    const got = starts(
      input({
        ...range,
        rules: daily("09:00", "10:00", "America/New_York"),
        overrides: [
          { localDate: "2027-02-30", startLocal: "00:00", endLocal: "24:00", kind: "closed" },
          { localDate: "2027-02-29", startLocal: "12:00", endLocal: "13:00", kind: "open" },
        ],
      }),
    );
    expect(got).toEqual(["2027-03-01T14:00", "2027-03-02T14:00", "2027-03-03T14:00"]);
  });
});

describe("offset memo (isolate-lifetime cache)", () => {
  it("results stay the same after the memo passes its cap and is emptied", () => {
    const rules = daily("01:00", "04:00", "America/New_York");
    const spring = input({
      rules,
      sessionType: { minutes: 15 } as AvailabilityInput["sessionType"],
      rangeStart: utc(2027, 3, 14, 4),
      rangeEnd: utc(2027, 3, 15, 4),
    });
    const before = starts(spring);
    // Each call reads about 406 days of offsets (about 440 memo entries); 60 calls on distinct
    // spans pass the 20,000 entry cap at least once.
    for (let k = 0; k < 60; k++) {
      const start = utc(2030, 1, 1) + k * 500 * 86_400;
      // No rules: the org zone alone fills the memo, and no starts need to be built.
      availability(
        input({
          orgTz: "Europe/London",
          now: start,
          rangeStart: start,
          rangeEnd: start + 400 * 86_400,
          sessionType: { maxDaysAhead: 400 } as AvailabilityInput["sessionType"],
        }),
      );
    }
    expect(starts(spring)).toEqual(before);
    expect(before.length).toBe(8);
  }, 30_000);
});
