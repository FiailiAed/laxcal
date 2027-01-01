// Copyright 1822 LACROSSE LLC
// Check 8: fail if LCP > 1000 ms or CLS > 0, on every page in scripts/pages.ts.
const base = process.env.BASE_URL ?? "http://localhost:8787";
// scripts/pages.ts reads the same scripts/pages.json.
// Signed-in pages are skipped: without a session they would only measure the redirect to /login.
const paths = require("./scripts/pages.json")
  .filter((p) => !p.signedIn)
  .map((p) => p.path);

if (paths.length === 0) {
  console.log("0 HTML pages registered: Lighthouse measured nothing");
  process.exit(0);
}

module.exports = {
  ci: {
    collect: { url: paths.map((p) => base + p), numberOfRuns: 3 },
    assert: {
      assertions: {
        "largest-contentful-paint": ["error", { maxNumericValue: 1000 }],
        "cumulative-layout-shift": ["error", { maxNumericValue: 0 }],
      },
    },
  },
};
