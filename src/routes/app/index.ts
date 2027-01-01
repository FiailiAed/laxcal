// Copyright 1822 LACROSSE LLC
// /app routes (PLAN 9.1, trainer). Every one needs a session (AC-4.5).
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { newId } from "../../db/ids.ts";
import { createOrganizationWithOwner } from "../../db/organizations.ts";
import { listMembershipsForUser } from "../../db/users.ts";
import { checkName, checkSlug, checkTimeZone, clipForEcho } from "../../domain/org-setup.ts";
import type { AppDeps, AppEnv } from "../../platform/context.ts";
import { database } from "../../platform/database.ts";
import { csrfValid, loadSession, type Session } from "../../platform/session.ts";
import { appHomePage } from "../../views/pages/app-home.tsx";
import { appStartPage, type StartErrors, type StartValues } from "../../views/pages/app-start.tsx";

type Ctx = Context<AppEnv>;

/** True for `/app` and everything under it, including paths no route matches. */
export function isAppPath(path: string): boolean {
  return path === "/app" || path.startsWith("/app/");
}

/**
 * AC-4.5: a global guard rather than `app.use("/app/*")`, so that `/app`, `/app/` and every
 * unmatched `/app/...` (a 404 for a signed-in trainer) are covered by one rule. Other paths pass
 * straight through and cost no D1 query.
 */
export function appGuard(deps: AppDeps): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (!isAppPath(c.req.path)) return next();
    const start = performance.now();
    const session = await loadSession(c.env, c.req.header("cookie"), deps.now());
    c.set("dbMs", (c.get("dbMs") ?? 0) + performance.now() - start);
    if (!session) {
      c.header("Cache-Control", "no-store");
      return c.redirect("/login", 303);
    }
    c.set("session", session);
    await next();
    c.header("Cache-Control", "no-store");
  };
}

function session(c: Ctx): Session {
  const s = c.get("session");
  // The guard runs first for every /app path; reaching here without a session is a wiring bug.
  if (!s) throw new Error("app route without session");
  return s;
}

async function timedDb<T>(c: Ctx, work: Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await work;
  } finally {
    c.set("dbMs", (c.get("dbMs") ?? 0) + performance.now() - start);
  }
}

function html(c: Ctx, render: () => string, status: 200 | 400 = 200): Response {
  const start = performance.now();
  const body = render();
  c.set("renderMs", performance.now() - start);
  return c.html(body, status);
}

function field(form: Record<string, unknown>, name: string): string {
  const v = form[name];
  return typeof v === "string" ? v : "";
}

export function appRoutes(deps: AppDeps) {
  return new Hono<AppEnv>()
    .get("/app", async (c) => {
      const s = session(c);
      const orgs = await timedDb(c, listMembershipsForUser(s.userId, database(c.env)));
      const first = orgs[0];
      if (!first) return c.redirect("/app/start", 303);
      return html(c, () => appHomePage(c.get("nonce"), s.csrf, first.name));
    })

    .get("/app/start", async (c) => {
      const s = session(c);
      const orgs = await timedDb(c, listMembershipsForUser(s.userId, database(c.env)));
      if (orgs.length > 0) return c.redirect("/app", 303);
      return html(c, () => appStartPage(c.get("nonce"), s.csrf));
    })

    .post("/app/start", async (c) => {
      const s = session(c);
      const form = await c.req.parseBody();
      if (!(await csrfValid(s, form._csrf))) return c.text("Forbidden", 403);
      const db = database(c.env);
      // One organization is created at sign-up; a second submit goes to /app.
      if ((await timedDb(c, listMembershipsForUser(s.userId, db))).length > 0) {
        return c.redirect("/app", 303);
      }
      const input = {
        name: field(form, "name"),
        slug: field(form, "slug"),
        tz: field(form, "tz"),
      };
      // Shown back on error, clipped so a huge post cannot bloat the page past C1.
      const values: StartValues = {
        ...clipForEcho(input),
        consent: field(form, "marketing_consent") === "1",
      };
      const name = checkName(input.name);
      const slug = checkSlug(input.slug);
      const tz = checkTimeZone(input.tz);
      if (!name.ok || !slug.ok || !tz.ok) {
        const errors: StartErrors = {};
        if (!name.ok) errors.name = name.error;
        if (!slug.ok) errors.slug = slug.error;
        if (!tz.ok) errors.tz = tz.error;
        return html(c, () => appStartPage(c.get("nonce"), s.csrf, values, errors), 400);
      }
      const now = deps.now();
      // Uniqueness is decided by the batch itself (the UNIQUE constraint), so a slug taken by a
      // concurrent request between any check and the insert still gets the "taken" answer.
      const created = await timedDb(
        c,
        createOrganizationWithOwner(
          {
            id: newId(),
            slug: slug.value,
            name: name.value,
            tz: tz.value,
            // AC-4.3: consent is recorded only when the box is ticked.
            marketingConsentAt: values.consent ? now : null,
            createdAt: now,
          },
          s.userId,
          db,
        ),
      );
      // Another request for this user created an organization first: one per sign-up.
      if (created === "has-organization") return c.redirect("/app", 303);
      if (created === "slug-taken") {
        const taken = { slug: "That link name is taken. Choose another." };
        return html(c, () => appStartPage(c.get("nonce"), s.csrf, values, taken), 400);
      }
      return c.redirect("/app", 303);
    });
}
