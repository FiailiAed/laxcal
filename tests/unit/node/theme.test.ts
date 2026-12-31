// Copyright 1822 LACROSSE LLC
import { expect, it } from "vitest";
import {
  contrastRatio,
  ThemeError,
  type ThemeInput,
  themeStyle,
} from "../../../src/views/theme.ts";

const org = (text: string, bg = "#ffffff", primary = "#0b5d56"): ThemeInput => ({
  theme_primary: primary,
  theme_bg: bg,
  theme_text: text,
});

it("computes WCAG contrast", () => {
  expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 10);
  expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 10);
  expect(contrastRatio("#777777", "#777777")).toBe(1);
});

it("returns three variables, lower-cased", () => {
  expect(themeStyle(org("#001822", "#FFFFF9", "#1BB1A7"))).toBe(
    ":root{--primary:#1bb1a7;--bg:#fffff9;--text:#001822}",
  );
});

it("accepts just above 4.5:1 and rejects just below, in both directions (AC-2.3)", () => {
  // Nearest greys to the limit on white and on black.
  expect(contrastRatio("#767676", "#ffffff")).toBeCloseTo(4.542, 3);
  expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.478, 3);
  expect(() => themeStyle(org("#767676"))).not.toThrow();
  expect(() => themeStyle(org("#777777"))).toThrow(ThemeError);
  expect(() => themeStyle(org("#ffffff", "#767676"))).not.toThrow();
  expect(() => themeStyle(org("#ffffff", "#777777"))).toThrow(ThemeError);
  expect(() => themeStyle(org("#757575", "#000000"))).not.toThrow();
  expect(() => themeStyle(org("#747474", "#000000"))).toThrow(ThemeError);
});

it("the default theme in base.css passes the same check", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync("src/styles/base.css", "utf8");
  const value = (name: string) => new RegExp(`--${name}: ?(#[0-9a-f]+)`).exec(css)?.[1] ?? "";
  const [primary, bg, text] = [value("primary"), value("bg"), value("text")];
  const long = (h: string) => h.replace(/^#(.)(.)(.)$/, "#$1$1$2$2$3$3");
  expect(() => themeStyle(org(long(text), long(bg), long(primary)))).not.toThrow();
});

it("rejects anything that is not #rrggbb, in every field", () => {
  const bad = [
    "",
    "red",
    "#fff",
    "#1234567",
    "#12345g",
    "123456",
    " #000000",
    "#000000 ",
    "#000000\n",
    "#000000;--x:1",
    "#000000}body{display:none",
    "</style><script>alert(1)</script>",
  ];
  for (const value of bad) {
    for (const field of ["theme_primary", "theme_bg", "theme_text"] as const) {
      expect(() => themeStyle({ ...org("#000000"), [field]: value }), `${field}=${value}`).toThrow(
        ThemeError,
      );
    }
  }
});
