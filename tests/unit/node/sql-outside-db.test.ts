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

/**
 * Splits a TypeScript source into its string literal bodies and its code with comments and
 * literals removed. Template literal parts are kept as one literal.
 */
function split(src: string): { literals: string[]; code: string } {
  const literals: string[] = [];
  let code = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i] ?? "";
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
      literals.push(body);
      code += '""';
      i = j + 1;
    } else {
      code += c;
      i++;
    }
  }
  return { literals, code };
}

const stringLiterals = (src: string) => split(src).literals;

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

// Code outside src/db must not run SQL itself: no `.prepare(`, `.batch(`, `.exec(` or `.dump(`
// call, and no use of a db module's test-only `__test__` export (it holds the raw SQL text).
// `.exec(` right after a regex literal (`/x/i.exec(s)`) is RegExp.exec, not D1, and is allowed; a
// named RegExp's `.exec(` is flagged anyway (fails closed: use `.match` or `.test`).
// src/platform/database.ts only hands the binding over; it calls none of them.
// The opaque `Db` handle is unwrapped only by src/db/handle.ts, so no other file may import it.
const DB_CALLS: RegExp[] = [
  /\.\s*prepare\s*\(/,
  /\.\s*batch\s*\(/,
  /(?<!\/[dgimsuvy]*)\.\s*exec\s*\(/,
  /\.\s*dump\s*\(/,
  /\b__test__\b/,
  /\bunwrap\b/,
];

// WP4 security review (INFO): the method scan above misses `const { prepare } = c.env.DB` and
// `c.env.DB["prepare"]`. So the raw binding itself is off limits: outside the two files that
// name it, no code may use a `DB` identifier, and no string literal may be "DB" (`c.env["DB"]`)
// or a D1 method name (`db["prepare"]`).
const DB_BINDING_FILES = [
  join("src", "platform", "database.ts"),
  join("src", "platform", "env.ts"),
];
const D1_NAMES = new Set(["DB", "prepare", "batch", "exec", "dump", "withSession"]);

function bindingUses(src: string): string[] {
  const { code, literals } = split(src);
  const found = [...code.matchAll(/\bDB\b/g)].map(() => "DB identifier");
  for (const l of literals) if (D1_NAMES.has(l)) found.push(`"${l}" literal`);
  return found;
}

/** Import specifiers that reach src/db/handle.ts. Read from the raw source (they are literals). */
function handleImports(src: string): string[] {
  return [...src.matchAll(/from\s+["']([^"']*\/db\/handle(?:\.ts)?)["']/g)].map((m) => m[1] ?? "");
}

function dbCalls(src: string): string[] {
  const { code } = split(src);
  return DB_CALLS.filter((re) => re.test(code)).map((re) => re.source);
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

  it.each(files)("%s runs no SQL itself and uses no __test__ export", (f) => {
    expect(dbCalls(readFileSync(f, "utf8"))).toEqual([]);
  });

  it.each(files.filter((f) => !DB_BINDING_FILES.includes(f)))(
    "%s does not touch the raw DB binding",
    (f) => {
      expect(bindingUses(readFileSync(f, "utf8"))).toEqual([]);
    },
  );

  it("the binding files exist, so the exemption is not stale", () => {
    for (const f of DB_BINDING_FILES) expect(files).toContain(f);
  });

  it("the binding detector bites on destructuring, bracket access and aliases", () => {
    expect(bindingUses("const { prepare } = c.env.DB;")).toEqual(["DB identifier"]);
    expect(bindingUses('await c.env.DB["prepare"](sql).all();')).toEqual([
      "DB identifier",
      '"prepare" literal',
    ]);
    expect(bindingUses('const d = c.env["DB"];')).toEqual(['"DB" literal']);
    expect(bindingUses("const { DB: d } = c.env;")).toEqual(["DB identifier"]);
    expect(bindingUses("const { DB } = env; await DB.exec(sql);")).toHaveLength(2);
    expect(bindingUses("const d = db[`batch`];")).toEqual(['"batch" literal']);
    expect(bindingUses("await c.env.DB.dump();")).toEqual(["DB identifier"]);
    // Not flagged: comments, words containing DB, and other text.
    expect(bindingUses("// c.env.DB in a comment\n/* DB */ const s = 'the DB is down';")).toEqual(
      [],
    );
    expect(bindingUses("const DBX = 1; const myDB = 2; const d_DB = 3;")).toEqual([]);
  });

  it.each(files)("%s does not import src/db/handle.ts", (f) => {
    expect(handleImports(readFileSync(f, "utf8"))).toEqual([]);
  });

  it("the handle import detector bites", () => {
    expect(handleImports('import { unwrap } from "../../db/handle.ts";')).toHaveLength(1);
    expect(handleImports("import { unwrap } from '../db/handle';")).toHaveLength(1);
    expect(handleImports('import { x } from "../db/handles-other.ts";')).toEqual([]);
    expect(dbCalls("const s = unwrap(db);")).toHaveLength(1);
  });

  it("the call detector bites on prepare, batch and __test__, and not on comments or text", () => {
    expect(dbCalls("const r = await db.prepare(x).all();")).toHaveLength(1);
    expect(dbCalls("await database(c.env)\n  .prepare(sql)")).toHaveLength(1);
    expect(dbCalls("await db.batch([a, b]);")).toHaveLength(1);
    expect(dbCalls('import { __test__ } from "../db/bookings.ts";')).toHaveLength(1);
    expect(dbCalls("db.prepare(bookings.__test__.queries.page)")).toHaveLength(2);
    expect(dbCalls("// db.prepare(x) in a comment\nconst s = 'call .prepare( later';")).toEqual([]);
    expect(dbCalls("const prepared = prepareForm(input);")).toEqual([]);
  });

  it("the call detector bites on exec and dump, but not on a regex literal's exec", () => {
    expect(dbCalls("await db.exec(sql);")).toHaveLength(1);
    expect(dbCalls("await env.DB\n  .exec(sql);")).toHaveLength(1);
    expect(dbCalls("const bytes = await db.dump();")).toHaveLength(1);
    expect(dbCalls("const re = X; re.exec(s);")).toHaveLength(1);
    expect(dbCalls("const m = /max-age=(\\d+)/i.exec(h);")).toEqual([]);
    expect(dbCalls("const m = /a/.exec(h);")).toEqual([]);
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
