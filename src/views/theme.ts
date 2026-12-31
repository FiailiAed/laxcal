// Copyright 1822 LACROSSE LLC
// P2: an organization theme is three CSS variables. Text on background must reach 4.5:1.

/** The theme columns of `organizations` (plan section 7). */
export type ThemeInput = { theme_primary: string; theme_bg: string; theme_text: string };

export const MIN_CONTRAST = 4.5;

const HEX = /^#[0-9a-f]{6}$/i;

export class ThemeError extends Error {}

function assertHex(name: string, value: string): string {
  // Exact match on the whole string, so nothing else can reach the style block.
  if (typeof value !== "string" || value.length !== 7 || !HEX.test(value)) {
    throw new ThemeError(`${name} must be a colour written as #rrggbb`);
  }
  return value.toLowerCase();
}

/** WCAG 2.x relative luminance of a `#rrggbb` colour. */
export function relativeLuminance(hex: string): number {
  const h = assertHex("colour", hex);
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const [lo, hi] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => x - y) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}

/** The `:root` rule for an organization. Throws ThemeError on bad hex or low contrast. */
export function themeStyle(org: ThemeInput): string {
  const primary = assertHex("theme_primary", org.theme_primary);
  const bg = assertHex("theme_bg", org.theme_bg);
  const text = assertHex("theme_text", org.theme_text);
  const ratio = contrastRatio(text, bg);
  if (ratio < MIN_CONTRAST) {
    throw new ThemeError(
      `text on background contrast is ${ratio.toFixed(2)}:1, below ${MIN_CONTRAST}:1`,
    );
  }
  return `:root{--primary:${primary};--bg:${bg};--text:${text}}`;
}
