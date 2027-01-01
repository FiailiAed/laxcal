// Copyright 1822 LACROSSE LLC
// /app/hours: weekly rules and date overrides of the signed-in trainer (PLAN 9.1, WP5).
import { Hono } from "hono";
import {
  createOverride,
  createRule,
  deleteOverride,
  endRule,
  getHoursPage,
  getOverride,
  getRule,
  type Override,
  type Rule,
  updateOverride,
  updateRule,
} from "../../db/availability.ts";
import { newId } from "../../db/ids.ts";
import type { TrainerOrg } from "../../db/users.ts";
import {
  addDays,
  checkOverride,
  checkRule,
  type Input,
  localDate,
  MAX_RULES,
  type OverrideValues,
  type RuleValues,
  zoneLabel,
} from "../../domain/session-setup.ts";
import type { AppDeps, AppEnv } from "../../platform/context.ts";
import { database } from "../../platform/database.ts";
import { appHoursPage } from "../../views/pages/app-hours.tsx";
import { appOverrideEditPage } from "../../views/pages/app-override-edit.tsx";
import { type FormState, ROWS } from "../../views/pages/app-parts.tsx";
import { appRuleEditPage } from "../../views/pages/app-rule-edit.tsx";
import { type Ctx, html, pageParam, post, session, timedDb, trainerOrg } from "./shared.ts";

const RULE_NAMES = ["weekday", "start", "end", "tz", "valid_from", "valid_to"] as const;
const OVERRIDE_NAMES = ["date", "start", "end", "kind"] as const;

const TOO_MANY = `You can have up to ${MAX_RULES} weekly hours. End one first.`;

const ruleRow = (id: string, v: RuleValues): Rule => ({
  id,
  weekday: v.weekday,
  startLocal: v.start,
  endLocal: v.end,
  tz: v.tz,
  validFrom: v.valid_from,
  validTo: v.valid_to,
});

const overrideRow = (id: string, v: OverrideValues): Override => ({
  id,
  localDate: v.date,
  startLocal: v.start,
  endLocal: v.end,
  kind: v.kind,
});

const ruleValues = (r: Rule): Input => ({
  weekday: String(r.weekday),
  start: r.startLocal,
  end: r.endLocal,
  tz: r.tz,
  valid_from: r.validFrom ?? "",
  valid_to: r.validTo ?? "",
});

const overrideValues = (o: Override): Input => ({
  date: o.localDate,
  start: o.startLocal,
  end: o.endLocal,
  kind: o.kind,
});

async function listPage(
  c: Ctx,
  org: TrainerOrg,
  now: number,
  forms: { ruleForm?: FormState; overrideForm?: FormState } = {},
): Promise<Response> {
  const s = session(c);
  const page = pageParam(c, "page");
  const opage = pageParam(c, "opage");
  const today = localDate(now, org.tz);
  const data = await timedDb(
    c,
    // A rule's "today" depends on its own zone; none is more than a day behind UTC's.
    getHoursPage(
      org.id,
      s.userId,
      addDays(localDate(now, "UTC"), -1),
      today,
      { limit: ROWS + 1, offset: (opage - 1) * ROWS },
      database(c.env),
    ),
  );
  // Ended rules are not listed.
  const current = data.rules.filter((r) => !r.validTo || r.validTo >= localDate(now, r.tz));
  const rejected = forms.ruleForm || forms.overrideForm;
  return html(
    c,
    () =>
      appHoursPage(c.get("nonce"), {
        csrf: s.csrf,
        rules: current
          .slice((page - 1) * ROWS, page * ROWS)
          .map((r) => ({ ...r, zone: zoneLabel(r.tz) })),
        rulePages: {
          page,
          hasNext: current.length > page * ROWS,
          href: (p) => `/app/hours?page=${p}&opage=${opage}`,
        },
        overrides: data.overrides
          .slice(0, ROWS)
          .map((o) => ({ ...o, zone: zoneLabel(org.tz, o.localDate) })),
        overridePages: {
          page: opage,
          hasNext: data.overrides.length > ROWS,
          href: (p) => `/app/hours?page=${page}&opage=${p}`,
        },
        tz: org.tz,
        ...forms,
      }),
    rejected ? 400 : 200,
  );
}

/** The edit page of the trainer's own rule, or 404. */
async function ruleEditPage(
  c: Ctx,
  org: TrainerOrg,
  id: string,
  rejected?: FormState,
): Promise<Response> {
  const s = session(c);
  const rule = await timedDb(c, getRule(org.id, s.userId, id, database(c.env)));
  if (!rule) return c.notFound();
  return html(
    c,
    () =>
      appRuleEditPage(c.get("nonce"), {
        csrf: s.csrf,
        id,
        zone: zoneLabel(rule.tz),
        form: rejected ?? { values: ruleValues(rule), errors: {} },
        rejected: rejected !== undefined,
      }),
    rejected ? 400 : 200,
  );
}

/** The edit page of the trainer's own override, or 404. */
async function overrideEditPage(
  c: Ctx,
  org: TrainerOrg,
  id: string,
  rejected?: FormState,
): Promise<Response> {
  const s = session(c);
  const o = await timedDb(c, getOverride(org.id, s.userId, id, database(c.env)));
  if (!o) return c.notFound();
  return html(
    c,
    () =>
      appOverrideEditPage(c.get("nonce"), {
        csrf: s.csrf,
        id,
        zone: zoneLabel(org.tz, o.localDate),
        form: rejected ?? { values: overrideValues(o), errors: {} },
        rejected: rejected !== undefined,
      }),
    rejected ? 400 : 200,
  );
}

export function hourRoutes(deps: AppDeps) {
  return new Hono<AppEnv>()
    .get("/app/hours", async (c) => {
      const org = await trainerOrg(c);
      return org instanceof Response ? org : listPage(c, org, deps.now());
    })

    .post("/app/hours/rules", async (c) => {
      const p = await post(c, RULE_NAMES);
      if (p instanceof Response) return p;
      const checked = checkRule(p.input, p.org.tz, deps.now());
      if (!checked.ok) {
        const ruleForm = { values: p.values, errors: checked.errors };
        return listPage(c, p.org, deps.now(), { ruleForm });
      }
      const row = { ...ruleRow(newId(), checked.value), createdAt: deps.now() };
      const today = localDate(deps.now(), p.org.tz);
      const userId = session(c).userId;
      // `post` has just checked the membership, so false means the cap.
      if (!(await timedDb(c, createRule(p.org.id, userId, row, database(c.env), today)))) {
        const ruleForm = { values: p.values, errors: {}, message: TOO_MANY };
        return listPage(c, p.org, deps.now(), { ruleForm });
      }
      return c.redirect("/app/hours", 303);
    })

    .get("/app/hours/rules/:id", async (c) => {
      const org = await trainerOrg(c);
      return org instanceof Response ? org : ruleEditPage(c, org, c.req.param("id"));
    })

    .post("/app/hours/rules/:id", async (c) => {
      const p = await post(c, RULE_NAMES);
      if (p instanceof Response) return p;
      const id = c.req.param("id");
      const checked = checkRule(p.input, p.org.tz, deps.now());
      if (!checked.ok) {
        return ruleEditPage(c, p.org, id, { values: p.values, errors: checked.errors });
      }
      const today = localDate(deps.now(), p.org.tz);
      const row = ruleRow(id, checked.value);
      const userId = session(c).userId;
      if (await timedDb(c, updateRule(p.org.id, userId, row, database(c.env), today))) {
        return c.redirect("/app/hours", 303);
      }
      // Not theirs (ruleEditPage answers 404), or an ended rule that the cap keeps ended.
      return ruleEditPage(c, p.org, id, { values: p.values, errors: {}, message: TOO_MANY });
    })

    .post("/app/hours/rules/:id/end", async (c) => {
      const p = await post(c, []);
      if (p instanceof Response) return p;
      const id = c.req.param("id");
      const userId = session(c).userId;
      const db = database(c.env);
      const rule = await timedDb(c, getRule(p.org.id, userId, id, db));
      if (!rule) return c.notFound();
      const yesterday = addDays(localDate(deps.now(), rule.tz), -1);
      await timedDb(c, endRule(p.org.id, userId, id, yesterday, db));
      return c.redirect("/app/hours", 303);
    })

    .post("/app/hours/overrides", async (c) => {
      const p = await post(c, OVERRIDE_NAMES);
      if (p instanceof Response) return p;
      const checked = checkOverride(p.input);
      if (!checked.ok) {
        const overrideForm = { values: p.values, errors: checked.errors };
        return listPage(c, p.org, deps.now(), { overrideForm });
      }
      const row = { ...overrideRow(newId(), checked.value), createdAt: deps.now() };
      if (!(await timedDb(c, createOverride(p.org.id, session(c).userId, row, database(c.env))))) {
        return c.notFound();
      }
      return c.redirect("/app/hours", 303);
    })

    .get("/app/hours/overrides/:id", async (c) => {
      const org = await trainerOrg(c);
      return org instanceof Response ? org : overrideEditPage(c, org, c.req.param("id"));
    })

    .post("/app/hours/overrides/:id", async (c) => {
      const p = await post(c, OVERRIDE_NAMES);
      if (p instanceof Response) return p;
      const id = c.req.param("id");
      const checked = checkOverride(p.input);
      if (!checked.ok) {
        return overrideEditPage(c, p.org, id, { values: p.values, errors: checked.errors });
      }
      const saved = await timedDb(
        c,
        updateOverride(
          p.org.id,
          session(c).userId,
          overrideRow(id, checked.value),
          database(c.env),
        ),
      );
      return saved ? c.redirect("/app/hours", 303) : c.notFound();
    })

    .post("/app/hours/overrides/:id/delete", async (c) => {
      const p = await post(c, []);
      if (p instanceof Response) return p;
      const done = await timedDb(
        c,
        deleteOverride(p.org.id, session(c).userId, c.req.param("id"), database(c.env)),
      );
      return done ? c.redirect("/app/hours", 303) : c.notFound();
    });
}
