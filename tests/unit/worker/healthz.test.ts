// Copyright 1822 LACROSSE LLC
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import app from "../../../src/index.ts";

it("GET /healthz returns 200 ok against local D1", async () => {
  const res = await app.request("/healthz", {}, env);
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("ok");
  expect(res.headers.get("cache-control")).toBe("no-store");
});
