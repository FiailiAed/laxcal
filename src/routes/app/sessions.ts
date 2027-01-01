// Copyright 1822 LACROSSE LLC
// /app/sessions and /app/locations (PLAN 9.1, WP5). Every one is under appGuard (AC-4.5).
import { Hono } from "hono";
import { newId } from "../../db/ids.ts";
import {
  createLocation,
  createSessionType,
  deleteLocation,
  getLocation,
  getSessionsPage,
  getSessionTypeBySlug,
  getSessionTypeForEdit,
  listLocationUsers,
  type SessionType,
  setSessionTypeActive,
  updateLocation,
  updateSessionType,
} from "../../db/session-types.ts";
import type { TrainerOrg } from "../../db/users.ts";
import {
  activationBlock,
  checkLocation,
  checkSessionType,
  type Input,
  MAX_LOCATIONS,
  PAID_REASON,
  type SessionTypeValues,
} from "../../domain/session-setup.ts";
import type { AppDeps, AppEnv } from "../../platform/context.ts";
import { database } from "../../platform/database.ts";
import { appLocationEditPage } from "../../views/pages/app-location-edit.tsx";
import { type FormState, ROWS } from "../../views/pages/app-parts.tsx";
import { appSessionEditPage } from "../../views/pages/app-session-edit.tsx";
import { appSessionsPage } from "../../views/pages/app-sessions.tsx";
import {
  type Ctx,
  html,
  type Post,
  pageParam,
  post,
  session,
  timedDb,
  trainerOrg,
} from "./shared.ts";

const SESSION_NAMES = [
  "name",
  "slug",
  "minutes",
  "price",
  "capacity",
  "location_id",
  "buffer_before_min",
  "buffer_after_min",
  "min_notice_hours",
  "max_days_ahead",
] as const;
const LOCATION_NAMES = ["name", "address"] as const;

const SLUG_TAKEN = "That link name is taken. Choose another.";
const BAD_LOCATION = "Choose a location from the list.";

function toRow(v: SessionTypeValues) {
  return {
    slug: v.slug,
    name: v.name,
    minutes: v.minutes,
    priceCents: v.price,
    capacity: v.capacity,
    locationId: v.location_id,
    bufferBeforeMin: v.buffer_before_min,
    bufferAfterMin: v.buffer_after_min,
    minNoticeHours: v.min_notice_hours,
    maxDaysAhead: v.max_days_ahead,
  };
}

function toValues(s: SessionType): Input {
  return {
    name: s.name,
    slug: s.slug,
    minutes: String(s.minutes),
    price: (s.priceCents / 100).toFixed(2),
    capacity: String(s.capacity),
    location_id: s.locationId ?? "",
    buffer_before_min: String(s.bufferBeforeMin),
    buffer_after_min: String(s.bufferAfterMin),
    min_notice_hours: String(s.minNoticeHours),
    max_days_ahead: String(s.maxDaysAhead),
  };
}

async function listPage(
  c: Ctx,
  org: TrainerOrg,
  forms: { sessionForm?: FormState; locationForm?: FormState } = {},
): Promise<Response> {
  const s = session(c);
  const page = pageParam(c, "page");
  const lpage = pageParam(c, "lpage");
  // One more than a page, to know whether there is a next one.
  const data = await timedDb(
    c,
    getSessionsPage(
      org.id,
      s.userId,
      { limit: ROWS + 1, offset: (page - 1) * ROWS },
      database(c.env),
    ),
  );
  const rejected = forms.sessionForm || forms.locationForm;
  return html(
    c,
    () =>
      appSessionsPage(c.get("nonce"), {
        csrf: s.csrf,
        sessionTypes: data.sessionTypes.slice(0, ROWS),
        sessionPages: {
          page,
          hasNext: data.sessionTypes.length > ROWS,
          href: (p) => `/app/sessions?page=${p}&lpage=${lpage}`,
        },
        locations: data.locations,
        listedLocations: data.locations.slice((lpage - 1) * ROWS, lpage * ROWS),
        locationPages: {
          page: lpage,
          hasNext: data.locations.length > lpage * ROWS,
          href: (p) => `/app/sessions?page=${page}&lpage=${p}`,
        },
        ...forms,
      }),
    rejected ? 400 : 200,
  );
}

/** The edit page of the trainer's own session type, or 404. */
async function editPage(
  c: Ctx,
  org: TrainerOrg,
  id: string,
  rejected?: FormState,
): Promise<Response> {
  const s = session(c);
  const { sessionType, locations } = await timedDb(
    c,
    getSessionTypeForEdit(org.id, s.userId, id, database(c.env)),
  );
  if (!sessionType) return c.notFound();
  return html(
    c,
    () =>
      appSessionEditPage(c.get("nonce"), {
        csrf: s.csrf,
        id,
        active: sessionType.active,
        blocked: activationBlock(sessionType.priceCents, org.chargesEnabled === 1),
        form: rejected ?? { values: toValues(sessionType), errors: {} },
        rejected: rejected !== undefined,
        locations,
      }),
    rejected ? 400 : 200,
  );
}

/** Whether a write failed because another session type of the organization holds the slug. */
async function slugHeldBy(c: Ctx, orgId: string, slug: string, exceptId: string | null) {
  const other = await timedDb(c, getSessionTypeBySlug(orgId, slug, database(c.env)));
  return other !== null && other.id !== exceptId;
}

async function saveLocation(c: Ctx, p: Post, id: string): Promise<Response> {
  const s = session(c);
  const checked = checkLocation(p.input);
  const db = database(c.env);
  if (!checked.ok) {
    if (!(await timedDb(c, getLocation(p.org.id, id, db)))) return c.notFound();
    const form = { values: p.values, errors: checked.errors };
    return html(
      c,
      () => appLocationEditPage(c.get("nonce"), { csrf: s.csrf, id, form, rejected: true }),
      400,
    );
  }
  if (!(await timedDb(c, updateLocation(p.org.id, id, checked.value, db)))) return c.notFound();
  return c.redirect("/app/sessions", 303);
}

export function sessionRoutes(deps: AppDeps) {
  return new Hono<AppEnv>()
    .get("/app/sessions", async (c) => {
      const org = await trainerOrg(c);
      return org instanceof Response ? org : listPage(c, org);
    })

    .post("/app/sessions", async (c) => {
      const p = await post(c, SESSION_NAMES);
      if (p instanceof Response) return p;
      const fail = (errors: FormState["errors"]) =>
        listPage(c, p.org, { sessionForm: { values: p.values, errors } });
      const checked = checkSessionType(p.input);
      if (!checked.ok) return fail(checked.errors);
      const id = newId();
      const row = toRow(checked.value);
      let created: boolean;
      try {
        created = await timedDb(
          c,
          createSessionType(
            p.org.id,
            {
              ...row,
              id,
              trainerId: session(c).userId,
              currency: "usd",
              active: 1,
              createdAt: deps.now(),
            },
            database(c.env),
          ),
        );
      } catch (e) {
        // Decided by the UNIQUE constraint, then confirmed by a lookup (not by D1's error text).
        if (await slugHeldBy(c, p.org.id, row.slug, null)) return fail({ slug: SLUG_TAKEN });
        throw e;
      }
      if (!created) return fail({ location_id: BAD_LOCATION });
      // AC-5.2: a paid type was saved inactive; its page says why.
      const blocked = activationBlock(row.priceCents, p.org.chargesEnabled === 1);
      return c.redirect(blocked ? `/app/sessions/${id}` : "/app/sessions", 303);
    })

    .get("/app/sessions/:id", async (c) => {
      const org = await trainerOrg(c);
      return org instanceof Response ? org : editPage(c, org, c.req.param("id"));
    })

    .post("/app/sessions/:id", async (c) => {
      const p = await post(c, SESSION_NAMES);
      if (p instanceof Response) return p;
      const id = c.req.param("id");
      const s = session(c);
      const fail = (errors: FormState["errors"]) =>
        editPage(c, p.org, id, { values: p.values, errors });
      const checked = checkSessionType(p.input);
      if (!checked.ok) return fail(checked.errors);
      const row = toRow(checked.value);
      let saved: boolean;
      try {
        saved = await timedDb(c, updateSessionType(p.org.id, s.userId, id, row, database(c.env)));
      } catch (e) {
        if (await slugHeldBy(c, p.org.id, row.slug, id)) return fail({ slug: SLUG_TAKEN });
        throw e;
      }
      // Nothing written: not this trainer's (editPage answers 404), or a foreign location.
      if (!saved) return fail({ location_id: BAD_LOCATION });
      const blocked = activationBlock(row.priceCents, p.org.chargesEnabled === 1);
      return c.redirect(blocked ? `/app/sessions/${id}` : "/app/sessions", 303);
    })

    .post("/app/sessions/:id/active", async (c) => {
      const p = await post(c, ["active"]);
      if (p instanceof Response) return p;
      const id = c.req.param("id");
      const active = p.input.active === "1" ? 1 : 0;
      const done = await timedDb(
        c,
        setSessionTypeActive(p.org.id, session(c).userId, id, active, database(c.env)),
      );
      if (done) return c.redirect("/app/sessions", 303);
      // Not this trainer's (editPage answers 404), or AC-5.2 refused it.
      const { sessionType } = await timedDb(
        c,
        getSessionTypeForEdit(p.org.id, session(c).userId, id, database(c.env)),
      );
      if (!sessionType) return c.notFound();
      return editPage(c, p.org, id, {
        values: toValues(sessionType),
        errors: {},
        message: PAID_REASON,
      });
    })

    .post("/app/locations", async (c) => {
      const p = await post(c, LOCATION_NAMES);
      if (p instanceof Response) return p;
      const checked = checkLocation(p.input);
      if (!checked.ok) {
        return listPage(c, p.org, { locationForm: { values: p.values, errors: checked.errors } });
      }
      const created = await timedDb(
        c,
        createLocation(
          p.org.id,
          { ...checked.value, id: newId(), createdAt: deps.now() },
          database(c.env),
        ),
      );
      if (!created) {
        const message = `You can have up to ${MAX_LOCATIONS} locations. Delete one first.`;
        return listPage(c, p.org, { locationForm: { values: p.values, errors: {}, message } });
      }
      return c.redirect("/app/sessions", 303);
    })

    .get("/app/locations/:id", async (c) => {
      const org = await trainerOrg(c);
      if (org instanceof Response) return org;
      const id = c.req.param("id");
      const location = await timedDb(c, getLocation(org.id, id, database(c.env)));
      if (!location) return c.notFound();
      const values = { name: location.name, address: location.address ?? "" };
      return html(c, () =>
        appLocationEditPage(c.get("nonce"), {
          csrf: session(c).csrf,
          id,
          form: { values, errors: {} },
        }),
      );
    })

    .post("/app/locations/:id", async (c) => {
      const p = await post(c, LOCATION_NAMES);
      return p instanceof Response ? p : saveLocation(c, p, c.req.param("id"));
    })

    .post("/app/locations/:id/delete", async (c) => {
      const p = await post(c, []);
      if (p instanceof Response) return p;
      const id = c.req.param("id");
      const db = database(c.env);
      if (await timedDb(c, deleteLocation(p.org.id, id, db))) {
        return c.redirect("/app/sessions", 303);
      }
      const location = await timedDb(c, getLocation(p.org.id, id, db));
      if (!location) return c.notFound();
      const users = await timedDb(c, listLocationUsers(p.org.id, id, db));
      const form = {
        values: { name: location.name, address: location.address ?? "" },
        errors: {},
        message: `Not deleted. These session types use it: ${users.join("; ")}.`,
      };
      return html(
        c,
        () =>
          appLocationEditPage(c.get("nonce"), {
            csrf: session(c).csrf,
            id,
            form,
            rejected: true,
          }),
        400,
      );
    });
}
