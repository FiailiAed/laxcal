// Copyright 1822 LACROSSE LLC
// Pieces shared by the booker pages (PLAN 9.1): the organization's theme (P2) and meta (P1).
import type { Child } from "hono/jsx";
import { renderPage } from "../layout.tsx";
import { type ThemeInput, themeStyle } from "../theme.ts";

export type OrgView = {
  name: string;
  slug: string;
  themePrimary: string | null;
  themeBg: string | null;
  themeText: string | null;
};

/** The organization's three colours when all are set and pass P2; otherwise LAXCAL's default. */
export function orgTheme(org: OrgView): ThemeInput | undefined {
  if (!org.themePrimary || !org.themeBg || !org.themeText) return undefined;
  const theme = {
    theme_primary: org.themePrimary,
    theme_bg: org.themeBg,
    theme_text: org.themeText,
  };
  try {
    themeStyle(theme);
    return theme;
  } catch {
    return undefined;
  }
}

/** P1: title and description become og:title and og:description in the layout. */
export function bookerPage(
  nonce: string,
  org: OrgView,
  title: string,
  description: string,
  children: Child,
): string {
  return renderPage({ nonce, title, description, theme: orgTheme(org), children });
}

const money = new Map<string, Intl.NumberFormat>();

/** "Free" for 0, otherwise the amount in its currency, for example "$25.00". */
export function price(cents: number, currency: string): string {
  if (cents === 0) return "Free";
  const code = currency.toUpperCase();
  let fmt = money.get(code);
  if (!fmt) {
    fmt = new Intl.NumberFormat("en-US", { style: "currency", currency: code });
    money.set(code, fmt);
  }
  return fmt.format(cents / 100);
}

/** "60 min, Free, North field": the facts a booker compares session types by. */
export function summary(s: {
  minutes: number;
  priceCents: number;
  currency: string;
  locationName: string | null;
}): string {
  const parts = [`${s.minutes} min`, price(s.priceCents, s.currency)];
  if (s.locationName) parts.push(s.locationName);
  return parts.join(", ");
}
