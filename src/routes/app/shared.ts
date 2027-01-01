// Copyright 1822 LACROSSE LLC
// Helpers every /app route uses. The guard in ./index.ts has already required a session.
import type { Context } from "hono";
import { getTrainerOrg, type TrainerOrg } from "../../db/users.ts";
import { clipValues, type Input } from "../../domain/session-setup.ts";
import type { AppEnv } from "../../platform/context.ts";
import { database } from "../../platform/database.ts";
import { csrfValid, type Session } from "../../platform/session.ts";

export type Ctx = Context<AppEnv>;

export function session(c: Ctx): Session {
  const s = c.get("session");
  // The guard runs first for every /app path; reaching here without a session is a wiring bug.
  if (!s) throw new Error("app route without session");
  return s;
}

export async function timedDb<T>(c: Ctx, work: Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await work;
  } finally {
    c.set("dbMs", (c.get("dbMs") ?? 0) + performance.now() - start);
  }
}

export function html(c: Ctx, render: () => string, status: 200 | 400 = 200): Response {
  const start = performance.now();
  const body = render();
  c.set("renderMs", performance.now() - start);
  return c.html(body, status);
}

export function field(form: Record<string, unknown>, name: string): string {
  const v = form[name];
  return typeof v === "string" ? v : "";
}

/** The signed-in user's organization, or the redirect to /app/start when there is none. */
export async function trainerOrg(c: Ctx): Promise<TrainerOrg | Response> {
  const org = await timedDb(c, getTrainerOrg(session(c).userId, database(c.env)));
  return org ?? c.redirect("/app/start", 303);
}

export type Post = {
  org: TrainerOrg;
  /** The named fields as submitted; validation sees these. */
  input: Input;
  /** The same, clipped: the only values ever shown back (C1). */
  values: Input;
};

/** A POST's common start: CSRF (P5, 403), then the organization. */
export async function post(c: Ctx, names: readonly string[]): Promise<Post | Response> {
  const form = await c.req.parseBody();
  if (!(await csrfValid(session(c), form._csrf))) return c.text("Forbidden", 403);
  const org = await trainerOrg(c);
  if (org instanceof Response) return org;
  const input = Object.fromEntries(names.map((n) => [n, field(form, n)]));
  return { org, input, values: clipValues(input) };
}

/** `?name=` as a page number from 1; anything else is page 1. */
export function pageParam(c: Ctx, name: string): number {
  const v = c.req.query(name) ?? "";
  return /^[1-9]\d{0,3}$/.test(v) ? Number(v) : 1;
}
