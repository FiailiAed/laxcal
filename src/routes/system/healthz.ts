// Copyright 1822 LACROSSE LLC
import type { Context } from "hono";

/** GET /healthz: 200 when the database answers, 503 otherwise. No guard (plan). */
export function healthz(ping: () => Promise<boolean>) {
  return async (c: Context): Promise<Response> => {
    const ok = await ping();
    return c.text(ok ? "ok" : "db unavailable", ok ? 200 : 503, {
      "cache-control": "no-store",
    });
  };
}
