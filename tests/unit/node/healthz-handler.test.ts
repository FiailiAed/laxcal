// Copyright 1822 LACROSSE LLC
import { Hono } from "hono";
import { expect, it } from "vitest";
import { healthz } from "../../../src/routes/system/healthz.ts";

const appWith = (ok: boolean) =>
  new Hono().get(
    "/healthz",
    healthz(async () => ok),
  );

it("returns 503 when the ping is false", async () => {
  const res = await appWith(false).request("/healthz");
  expect(res.status).toBe(503);
  expect(await res.text()).toBe("db unavailable");
  expect(res.headers.get("cache-control")).toBe("no-store");
});

it("returns 200 when the ping is true", async () => {
  const res = await appWith(true).request("/healthz");
  expect(res.status).toBe(200);
  expect(await res.text()).toBe("ok");
});
