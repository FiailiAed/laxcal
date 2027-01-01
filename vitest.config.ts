// Copyright 1822 LACROSSE LLC
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// WP6 (Colin, "Yes, isolate it"): the AC-6.4 timing test runs alone in its own project, `perf`, so
// the CPU-heavy property tests cannot stretch its tail. The project exists only when the command
// names it (`--project perf` or `--project=perf`, as `npm run test:perf` and CI check 3 do), so
// `npm test` and a plain `vitest run` never run it in parallel with everything else. Naming it is
// never a silent skip: without the project, `--project perf` fails with "No projects matched".
// tests/unit/node/perf-project.test.ts checks that CI and package.json still run it.
const PERF_FILE = "tests/unit/worker/availability-perf.test.ts";
const argv = process.argv;
const wantsPerf = argv.some(
  (a, i) => a === "--project=perf" || (a === "--project" && argv[i + 1] === "perf"),
);

// WP7: the two booking keys, with the same test-only values as .dev.vars.example. On staging and
// preview they are Worker secrets.
const DEV_KEYS = {
  RATE_LIMIT_KEY: "not-a-secret-not-a-secret-not-a-secret", // gitleaks:allow
  FORM_TOKEN_KEY: "not-a-secret-not-a-secret-not-a-secret", // gitleaks:allow
};

export default defineConfig(async () => {
  // WP3: the Workers tests run against a local D1 with migrations/ applied. The migrations are read
  // here in Node and handed to the test runtime as a test-only binding, then applied by the setup
  // file. Pattern from the plugin's own D1 example:
  // https://github.com/cloudflare/workers-sdk/tree/main/fixtures/vitest-plugin-examples/d1
  const migrations = await readD1Migrations("migrations");
  return {
    test: {
      coverage: {
        provider: "istanbul" as const,
        // Verified (vitest 5.1, istanbul): with only statement-free files (src/domain/index.ts is
        // `export {}`) the report says "Unknown%" and the gate passes vacuously. As soon as a domain
        // file with statements exists, the 95% line and branch thresholds apply and fail below it.
        include: ["src/domain/**"],
        reporter: ["text", "json-summary"],
        thresholds: { lines: 95, branches: 95 },
      },
      projects: [
        {
          plugins: [
            cloudflareTest({
              wrangler: { configPath: "./wrangler.jsonc" },
              miniflare: { bindings: { TEST_MIGRATIONS: migrations, ...DEV_KEYS } },
            }),
          ],
          test: {
            name: "workers",
            include: ["tests/unit/worker/**/*.test.ts"],
            exclude: [PERF_FILE],
            setupFiles: ["tests/unit/worker/apply-migrations.ts"],
          },
        },
        ...(wantsPerf
          ? [
              {
                plugins: [
                  cloudflareTest({
                    wrangler: { configPath: "./wrangler.jsonc" },
                    miniflare: { bindings: { TEST_MIGRATIONS: migrations, ...DEV_KEYS } },
                  }),
                ],
                test: { name: "perf", include: [PERF_FILE] },
              },
            ]
          : []),
        {
          test: {
            name: "node",
            environment: "node",
            include: ["tests/unit/node/**/*.test.ts", "tests/property/**/*.test.ts"],
          },
        },
      ],
    },
  };
});
