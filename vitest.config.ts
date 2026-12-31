// Copyright 1822 LACROSSE LLC
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    coverage: {
      provider: "istanbul",
      // Verified (vitest 5.1, istanbul): with only statement-free files (src/domain/index.ts is
      // `export {}`) the report says "Unknown%" and the gate passes vacuously. As soon as a domain
      // file with statements exists, the 95% line and branch thresholds apply and fail below it.
      include: ["src/domain/**"],
      reporter: ["text", "json-summary"],
      thresholds: { lines: 95, branches: 95 },
    },
    projects: [
      {
        plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })],
        test: { name: "workers", include: ["tests/unit/worker/**/*.test.ts"] },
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
});
