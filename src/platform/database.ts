// Copyright 1822 LACROSSE LLC
import type { Env } from "./env.ts";

/** True when D1 answers `SELECT 1`. Never throws. */
export async function pingDatabase(env: Env): Promise<boolean> {
  try {
    const row = await env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    return row?.ok === 1;
  } catch {
    return false;
  }
}
