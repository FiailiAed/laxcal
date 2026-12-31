// Copyright 1822 LACROSSE LLC
// AC-3.2 / SEC4: SQL lives only in src/db/. Every string literal (quotes and template literals)
// in src/**/*.ts(x) outside src/db/ is scanned for SQL statement shapes.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function walk(d: string): string[] {
  return readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** String literal bodies of a TypeScript source. Comments are skipped; template parts are kept. */
function stringLiterals(src: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") {
      const end = src.indexOf("\n", i);
      i = end < 0 ? src.length : end;
    } else if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      i = end < 0 ? src.length : end + 2;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      let body = "";
      while (j < src.length && src[j] !== c) {
        if (src[j] === "\\") {
          body += src[j + 1] ?? "";
          j += 2;
        } else {
          body += src[j];
          j++;
        }
      }
      out.push(body);
      i = j + 1;
    } else {
      i++;
    }
  }
  return out;
}

// Upper-case keywords are how this repo writes SQL; the case-insensitive shapes catch the rest.
const SQL_SHAPES: RegExp[] = [
  /\b(SELECT|INSERT|UPDATE|DELETE|REPLACE|PRAGMA|CREATE|DROP|ALTER|WITH)\s/,
  /\bselect\b[\s\S]*\bfrom\b/i,
  /\binsert\s+(or\s+\w+\s+)?into\b/i,
  /\bupdate\s+\w+\s+set\b/i,
  /\bdelete\s+from\b/i,
  /\b(create|drop|alter)\s+(table|index|view|trigger)\b/i,
];

function sqlLiterals(src: string): string[] {
  return stringLiterals(src).filter((s) => SQL_SHAPES.some((re) => re.test(s)));
}

const files = walk("src").filter(
  (f) =>
    /\.tsx?$/.test(f) &&
    !f.startsWith(`${join("src", "db")}/`) &&
    !f.endsWith("worker-configuration.d.ts"),
);

describe("AC-3.2: no SQL string outside src/db/", () => {
  it("scans the source files", () => {
    expect(files.length).toBeGreaterThan(5);
    expect(files.some((f) => f.startsWith("src/db/"))).toBe(false);
  });

  it.each(files)("%s has no SQL literal", (f) => {
    expect(sqlLiterals(readFileSync(f, "utf8"))).toEqual([]);
  });

  // Prose shaped like "select ... from" is flagged on purpose: the check fails closed.
  it("the detector finds SQL in every quoting style and skips comments", () => {
    const src = [
      `const a = "SELECT 1 AS ok";`,
      `const b = 'insert into users (id) values (?)';`,
      "const c = `UPDATE bookings SET status = ?`;",
      `const d = "delete   from events";`,
      "const e = `select id\n  from organizations where slug = ?`;",
      `const f = "CREATE INDEX i ON t (c)";`,
      `// SELECT * FROM users in a comment`,
      `/* DELETE FROM events */`,
      `const g = "Delete booking";`,
      `const h = "Select a time from the list below";`,
      `const i = "Pick a time";`,
    ].join("\n");
    expect(sqlLiterals(src)).toEqual([
      "SELECT 1 AS ok",
      "insert into users (id) values (?)",
      "UPDATE bookings SET status = ?",
      "delete   from events",
      "select id\n  from organizations where slug = ?",
      "CREATE INDEX i ON t (c)",
      "Select a time from the list below",
    ]);
  });
});
