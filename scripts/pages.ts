// Copyright 1822 LACROSSE LLC
// Registry of every HTML page. Budget (check 5), axe (7) and Lighthouse (8) read this list.
// The data lives in pages.json so lighthouserc.cjs can require() it without a TypeScript loader.
import data from "./pages.json" with { type: "json" };

export type Page = {
  name: string;
  path: string;
  /** Local D1 rows the page needs, applied by scripts/budget.ts. */
  fixtureSql?: string;
  /**
   * Needs a session. scripts/budget.ts signs in with the lists fixture's session in the local D1;
   * axe and Lighthouse run against a deployed Worker, which has no such session, so they skip
   * these (axe checks tests/fixtures/pages/ instead).
   */
  signedIn?: boolean;
};

export const pages: Page[] = data as Page[];
