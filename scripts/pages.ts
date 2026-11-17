// Copyright 1822 LACROSSE LLC
// Registry of every HTML page. Budget (check 5), axe (7) and Lighthouse (8) read this list.
// The data lives in pages.json so lighthouserc.cjs can require() it without a TypeScript loader.
import data from "./pages.json" with { type: "json" };

export type Page = { name: string; path: string; fixtureSql?: string };

export const pages: Page[] = data as Page[];
