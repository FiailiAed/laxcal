// Copyright 1822 LACROSSE LLC
// AC-6.1: the availability engine is pure. It imports nothing from platform/, db/ or providers/
// (only other src/domain/ modules, which are held to the same rule here), and reads no clock.
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";
import { availability, type Rule } from "../../../src/domain/availability.ts";

const DOMAIN = normalize("src/domain");
const ROOTS = ["src/domain/availability.ts", "src/domain/cells.ts"];

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

/** Every module specifier in static imports, re-exports and dynamic imports. */
function specifiers(src: string): string[] {
  const code = stripComments(src);
  const out: string[] = [];
  for (const re of [
    /\bimport\s+(?:type\s+)?(?:[^"'`;]*?\sfrom\s+)?["']([^"']+)["']/g,
    /\bexport\s+(?:type\s+)?[^"'`;]*?\sfrom\s+["']([^"']+)["']/g,
    /\bimport\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g,
    /\brequire\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g,
  ]) {
    for (const m of code.matchAll(re)) out.push(m[1] as string);
  }
  return out;
}

/** An `import(` whose argument is not one plain string literal cannot be checked, so it fails. */
function nonLiteralImports(src: string): string[] {
  const code = stripComments(src);
  const out: string[] = [];
  for (const m of code.matchAll(/\bimport\s*\(([^)]*)\)?/g)) {
    const arg = (m[1] ?? "").trim();
    if (!/^(?:"[^"]*"|'[^']*'|`[^`$]*`)$/.test(arg)) out.push(m[0]);
  }
  return out;
}

/** The engine and everything it imports, transitively. Fails on any import outside src/domain. */
function closure(): Map<string, string> {
  const seen = new Map<string, string>();
  const todo = [...ROOTS];
  while (todo.length > 0) {
    const file = normalize(todo.pop() as string);
    if (seen.has(file)) continue;
    const src = readFileSync(file, "utf8");
    seen.set(file, src);
    expect(
      nonLiteralImports(src),
      `${file} has a dynamic import that is not a string literal`,
    ).toEqual([]);
    for (const spec of specifiers(src)) {
      expect(
        spec.startsWith("./") || spec.startsWith("../"),
        `${file} imports package "${spec}"`,
      ).toBe(true);
      const target = normalize(join(dirname(file), spec));
      expect(dirname(target), `${file} imports ${spec}, outside src/domain`).toBe(DOMAIN);
      todo.push(target);
    }
  }
  return seen;
}

describe("AC-6.1: availability engine imports", () => {
  it("imports only src/domain modules, transitively; never platform/, db/ or providers/", () => {
    const files = closure();
    expect([...files.keys()].sort()).toEqual(["src/domain/availability.ts", "src/domain/cells.ts"]);
    for (const [file, src] of files) {
      expect(stripComments(src), file).not.toMatch(/\b(platform|db|providers)\//);
      expect(stripComments(src), file).not.toMatch(/cloudflare:|node:/);
    }
  });

  it("reads no clock and no randomness: now is an input", () => {
    for (const [file, src] of closure()) {
      const code = stripComments(src);
      expect(code, file).not.toMatch(/Date\.now\s*\(/);
      expect(code, file).not.toMatch(/new\s+Date\s*\(\s*\)/);
      expect(code, file).not.toMatch(/performance\.now|Math\.random|crypto\./);
    }
  });

  it("the import scanner finds the import forms it must reject", () => {
    const src = [
      'import { a } from "../db/x.ts";',
      'import type { B } from "../platform/env.ts";',
      'export { c } from "../providers/calendar/index.ts";',
      'const d = await import("../db/y.ts");',
      'import "./side-effect.ts";',
    ].join("\n");
    expect(specifiers(src)).toEqual([
      "../db/x.ts",
      "../platform/env.ts",
      "./side-effect.ts",
      "../providers/calendar/index.ts",
      "../db/y.ts",
    ]);
  });

  it("the scanner rejects a dynamic import that is not a plain string literal", () => {
    expect(nonLiteralImports('const a = await import("./cells.ts");')).toEqual([]);
    expect(nonLiteralImports("const b = await import(name);")).toHaveLength(1);
    expect(nonLiteralImports("const c = await import(`../$" + "{dir}/x.ts`);")).toHaveLength(1);
    expect(nonLiteralImports('const d = await import("../db/" + "x.ts");')).toHaveLength(1);
  });
});

describe("AC-6.1: availability reads no clock or randomness at run time (behavioural)", () => {
  const utc = (y: number, mo: number, d: number, h = 0) => Date.UTC(y, mo - 1, d, h) / 1000;
  const daily = (tz: string): Rule[] =>
    [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
      weekday,
      startLocal: "01:00",
      endLocal: "17:00",
      tz,
      validFrom: "2027-01-01",
      validTo: "2027-12-31",
    }));
  // DST days in New York and Lord Howe, a fixed zone, overrides, busy blocks and occurrences.
  const cases = [
    [utc(2027, 3, 13), "America/New_York"],
    [utc(2027, 11, 6), "America/New_York"],
    [utc(2027, 10, 2), "Australia/Lord_Howe"],
    [utc(2027, 6, 15), "Asia/Kolkata"],
  ] as const;
  const run = () =>
    cases.map(([base, tz]) =>
      availability({
        rules: [...daily(tz), ...daily("America/Los_Angeles")],
        overrides: [
          { localDate: "2027-03-14", startLocal: "09:00", endLocal: "10:00", kind: "closed" },
          { localDate: "2027-11-07", startLocal: "18:00", endLocal: "20:00", kind: "open" },
        ],
        busy: [{ startAt: base + 20 * 3600, endAt: base + 22 * 3600 }],
        occurrences: [
          {
            sessionTypeId: "other",
            startAt: base + 30 * 3600,
            endAt: base + 31 * 3600,
            capacity: 1,
            liveSeats: 1,
            bufferBeforeMin: 5,
            bufferAfterMin: 5,
          },
          {
            sessionTypeId: "st",
            startAt: base + 40 * 3600,
            endAt: base + 41 * 3600,
            capacity: 3,
            liveSeats: 1,
            bufferBeforeMin: 0,
            bufferAfterMin: 0,
            claimedCells: [base + 40 * 3600],
          },
        ],
        sessionType: {
          id: "st",
          minutes: 60,
          capacity: 3,
          bufferBeforeMin: 10,
          bufferAfterMin: 10,
          minNoticeHours: 1,
          maxDaysAhead: 30,
        },
        rangeStart: base,
        rangeEnd: base + 3 * 86_400,
        now: base - 86_400,
        orgTz: tz,
      }),
    );

  it("gives the same result with Date.now, new Date(), performance.now, Math.random and clock-reading Intl calls made to throw", () => {
    const expected = run();
    expect(expected.every((r) => r.length > 10)).toBe(true);

    const RealDate = Date;
    const boom = (what: string) => () => {
      throw new Error(`availability read the clock or randomness: ${what}`);
    };
    class NoClockDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date> | []) {
        if (args.length === 0) boom("new Date()")();
        super(...(args as ConstructorParameters<typeof Date>));
      }
      static override now = boom("Date.now()");
    }
    const realPerfNow = performance.now;
    const realRandom = Math.random;
    const proto = Intl.DateTimeFormat.prototype;
    const realFormat = Object.getOwnPropertyDescriptor(proto, "format") as PropertyDescriptor;
    const realParts = proto.formatToParts;
    let got: ReturnType<typeof run>;
    try {
      globalThis.Date = NoClockDate as unknown as DateConstructor;
      performance.now = boom("performance.now()");
      Math.random = boom("Math.random()");
      Object.defineProperty(proto, "format", {
        configurable: true,
        get() {
          const bound = (realFormat.get as () => (d?: Date | number) => string).call(this);
          return (d?: Date | number) =>
            d === undefined ? boom("Intl format() with no date")() : bound(d);
        },
      });
      proto.formatToParts = function (d?: Date | number) {
        if (d === undefined) boom("Intl formatToParts() with no date")();
        return realParts.call(this, d);
      };
      got = run();
    } finally {
      globalThis.Date = RealDate;
      performance.now = realPerfNow;
      Math.random = realRandom;
      Object.defineProperty(proto, "format", realFormat);
      proto.formatToParts = realParts;
    }
    expect(got).toEqual(expected);
  });

  it("the stubs do catch a clock read", () => {
    const RealDate = Date;
    try {
      globalThis.Date = class extends RealDate {
        static override now = () => {
          throw new Error("clock");
        };
      } as unknown as DateConstructor;
      expect(() => Date.now()).toThrow("clock");
    } finally {
      globalThis.Date = RealDate;
    }
  });
});
