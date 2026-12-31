// Copyright 1822 LACROSSE LLC
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { measure } from "../../../scripts/lib/budget-core.ts";

it("base.css is at most 4,000 bytes after Brotli q11 (AC-2.1)", () => {
  const css = readFileSync("src/styles/base.css", "utf8");
  expect(measure(css).q11).toBeLessThanOrEqual(4000);
  expect(css).not.toMatch(/@import|url\(|<\/style/i);
});

it("only the layout uses the raw HTML helper (SEC6)", async () => {
  const { readdirSync } = await import("node:fs");
  const users = (readdirSync("src", { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".d.ts"))
    .filter((f) => /\braw\(|dangerouslySetInnerHTML/.test(readFileSync(`src/${f}`, "utf8")));
  expect(users).toEqual(["views/layout.tsx"]);
});
