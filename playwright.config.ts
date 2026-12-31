// Copyright 1822 LACROSSE LLC
import { defineConfig } from "@playwright/test";

// Each spec runs twice: with JavaScript on and with JavaScript off (plan check 6).
// The axe spec runs in js-on only, because axe needs JavaScript to inject itself.
export default defineConfig({
  testDir: "tests/e2e",
  reporter: [["list"]],
  use: { baseURL: process.env.BASE_URL ?? "http://localhost:8787" },
  projects: [
    { name: "js-on", use: { javaScriptEnabled: true } },
    { name: "js-off", use: { javaScriptEnabled: false }, testIgnore: /a11y\.spec\.ts/ },
  ],
});
