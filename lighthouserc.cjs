// Copyright 1822 LACROSSE LLC
// Check 8: fail if LCP > 1000 ms or CLS > 0, on every page in scripts/pages.ts.
const fs = require("node:fs");

const base = process.env.BASE_URL ?? "http://localhost:8787";
// pages.ts is TypeScript; read the registry without a loader.
const src = fs.readFileSync(`${__dirname}/scripts/pages.ts`, "utf8");
const paths = [...src.matchAll(/path:\s*"([^"]+)"/g)].map((m) => m[1]);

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
