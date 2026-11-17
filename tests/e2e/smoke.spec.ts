// Copyright 1822 LACROSSE LLC
import { expect, test } from "@playwright/test";

test("healthz answers ok @smoke", async ({ request }) => {
  const res = await request.get("/healthz");
  expect(res.status()).toBe(200);
  expect(await res.text()).toBe("ok");
});
