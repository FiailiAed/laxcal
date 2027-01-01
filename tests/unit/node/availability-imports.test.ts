// Copyright 1822 LACROSSE LLC
// AC-6.1: the availability engine is pure. It imports nothing from platform/, db/ or providers/
// (only other src/domain/ modules, which are held to the same rule here), and reads no clock.
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";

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

/** The engine and everything it imports, transitively. Fails on any import outside src/domain. */
function closure(): Map<string, string> {
  const seen = new Map<string, string>();
  const todo = [...ROOTS];
  while (todo.length > 0) {
    const file = normalize(todo.pop() as string);
    if (seen.has(file)) continue;
    const src = readFileSync(file, "utf8");
    seen.set(file, src);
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
});
