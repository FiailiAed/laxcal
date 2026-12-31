// Copyright 1822 LACROSSE LLC
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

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
              miniflare: { bindings: { TEST_MIGRATIONS: migrations } },
            }),
          ],
          test: {
            name: "workers",
            include: ["tests/unit/worker/**/*.test.ts"],
            setupFiles: ["tests/unit/worker/apply-migrations.ts"],
          },
        },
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
