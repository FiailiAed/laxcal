// Copyright 1822 LACROSSE LLC
import { expect, test } from "@playwright/test";

const cases = [
  { path: "/", title: "LAXCAL: booking for lacrosse training", text: "free booking software" },
  { path: "/privacy", title: "Privacy | LAXCAL", text: "[[LEGAL: privacy]]" },
  { path: "/terms", title: "Terms | LAXCAL", text: "[[LEGAL: terms]]" },
];

for (const c of cases) {
  const tag = c.path === "/" ? " @smoke" : "";
  test(`static page ${c.path}${tag}`, async ({ page }) => {
    const urls: string[] = [];
    page.on("request", (r) => urls.push(r.url()));
    const res = await page.goto(c.path);
    expect(res?.status()).toBe(200);
    await expect(page).toHaveTitle(c.title);
    await expect(page.getByText(c.text)).toBeVisible();
    // The CSP nonce let the inline stylesheet apply.
    await expect(page.locator("main")).toHaveCSS("max-width", "640px");
    // No external requests (C5).
    const origin = new URL(page.url()).origin;
    expect(urls.filter((u) => new URL(u).origin !== origin)).toEqual([]);
    // Readable at 320px: no sideways scrolling.
    await page.setViewportSize({ width: 320, height: 640 });
    const box = await page.locator("body").boundingBox();
    expect(box?.width).toBeLessThanOrEqual(320);
  });
}
