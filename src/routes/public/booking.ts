// Copyright 1822 LACROSSE LLC
// The booker pages (PLAN 9.1): /{org}, /{org}/{session}, /{org}/{session}/book and /b/{token}.
// Registered last in src/index.ts, so every fixed path (/app, /login, /healthz, ...) answers first;
// reserved and malformed slugs (P6) are 404 without a D1 query.
import { type Context, Hono } from "hono";
import { getBookingByTokenHash } from "../../db/bookings.ts";
import type { Organization } from "../../db/organizations.ts";
import { loadOrgPage } from "../../db/public.ts";
import type { SessionType } from "../../db/session-types.ts";
import { checkBooker, echo, FIELDS, type FieldName } from "../../domain/booking-form.ts";
import { UPCOMING_PER_EMAIL } from "../../domain/claim.ts";
import { WP7_HANDLERS } from "../../domain/effects.ts";
import { checkSlug } from "../../domain/org-setup.ts";
import { addDays, localDate } from "../../domain/session-setup.ts";
import { describeInstant, isDate, longWhen, monthDay } from "../../domain/time.ts";
import type { AppDeps, AppEnv } from "../../platform/context.ts";
import { sha256Hex } from "../../platform/crypto.ts";
import { database } from "../../platform/database.ts";
import { checkFormToken, crossSite, issueFormToken } from "../../platform/form-token.ts";
import { clientIp, networkHashes, usableKey } from "../../platform/rate-limit.ts";
import { noCalendar } from "../../providers/calendar/index.ts";
import { type BookForm, bookPage } from "../../views/pages/public-book.tsx";
import { bookingPage } from "../../views/pages/public-booking.tsx";
import { orgPage } from "../../views/pages/public-org.tsx";
import { sessionPage } from "../../views/pages/public-session.tsx";
import {
  type Bookable,
  type BookDeps,
  bookFree,
  DAYS_SHOWN,
  loadBookable,
  loadSlots,
  slotsAt,
  type Timing,
  utcDate,
} from "./book-flow.ts";

type Ctx = Context<AppEnv>;
type Status = 200 | 400 | 403 | 409 | 429 | 503;

/** SEC3: 128 random bits in base64url is 22 characters. */
const TOKEN = /^[A-Za-z0-9_-]{22}$/;

const MESSAGES = {
  gone: "That time is no longer available. Choose another time.",
  taken: "Someone booked that time just before you. Choose another time.",
  expired: "This form is out of date. Choose your time again.",
  paid: "This session needs online payment, which is not available yet. Contact the organization to book it.",
  closed: "Online booking is not available right now. Try again later.",
  calendar: "We could not check the trainer's calendar. Try again in a few minutes.",
  network: "Too many bookings were made from your network in the last hour. Try again later.",
  wide: "Too many bookings were made from your internet provider's network in the last hour. Try again later.",
  email:
    "This email address already has 2 bookings waiting to be finished. Finish or wait for those first.",
  upcoming: `This email address already has ${UPCOMING_PER_EMAIL} upcoming bookings with this organization. Contact the organization to book more.`,
  retry: "Your booking was not sent. Check your details and try again.",
} as const;

function finish(c: Ctx, t: Timing, render: () => string, status: Status = 200): Response {
  c.set("dbMs", (c.get("dbMs") ?? 0) + t.db);
  c.set("availMs", (c.get("availMs") ?? 0) + t.avail);
  const start = performance.now();
  const body = render();
  c.set("renderMs", performance.now() - start);
  return c.html(body, status);
}

/**
 * `?from=` or a start's date, as a local date from today to the session type's horizon (PLAN 8.1
 * step 5): later dates can hold no start, so they are not worth a query.
 */
function clampFrom(date: string | undefined, today: string, horizonDays: number): string {
  if (!date || !isDate(date) || date < today) return today;
  const last = addDays(today, horizonDays);
  return date > last ? last : date;
}

/** A unix-seconds start from untrusted text, or null. */
function parseStart(v: unknown): number | null {
  return typeof v === "string" && /^[1-9]\d{8,10}$/.test(v) ? Number(v) : null;
}

export function bookingRoutes(deps: AppDeps) {
  const flow: BookDeps = {
    now: deps.now,
    calendar: deps.calendar ?? noCalendar,
    effects: deps.effects ?? WP7_HANDLERS,
    sleep: deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    ...(deps.ledger ? { ledger: deps.ledger } : {}),
  };

  /** The time list for 14 days from `fromDate`, optionally with a notice. */
  async function timeList(
    c: Ctx,
    t: Timing,
    b: Bookable,
    fromDate: string,
    notice?: string,
    status: Status = 200,
    /** Read the times again instead of reusing b's rows (after a lost race, review S1). */
    fresh = false,
  ): Promise<Response> {
    const { org, st } = b;
    const now = deps.now();
    const today = localDate(now, org.tz);
    const { slots } = fresh
      ? await loadSlots(database(c.env), org, st, fromDate, now, t)
      : await slotsAt(database(c.env), b, fromDate, now, t);
    const base = `/${org.slug}/${st.slug}`;
    const next = addDays(fromDate, DAYS_SHOWN);
    const previous = addDays(fromDate, -DAYS_SHOWN);
    return finish(
      c,
      t,
      () =>
        sessionPage(c.get("nonce"), {
          org,
          session: st,
          tz: org.tz,
          slots,
          range: `${monthDay(fromDate)} to ${monthDay(addDays(next, -1))}`,
          currentHref: `${base}?from=${fromDate}`,
          previousHref:
            fromDate > today
              ? `${base}?from=${clampFrom(previous, today, st.maxDaysAhead)}`
              : undefined,
          nextHref: next <= addDays(today, st.maxDaysAhead) ? `${base}?from=${next}` : undefined,
          notice,
        }),
      status,
    );
  }

  /** The 14 days to show around a chosen start: from its local date, clamped. */
  function fromOf(org: Organization, st: SessionType, startAt: number): string {
    const today = localDate(deps.now(), org.tz);
    return clampFrom(describeInstant(startAt, org.tz).date, today, st.maxDaysAhead);
  }

  /** The book page with a fresh form token, or the time list when booking is closed. */
  async function bookForm(
    c: Ctx,
    t: Timing,
    b: Bookable,
    startAt: number,
    extra: { form?: BookForm; notice?: string; status?: Status } = {},
  ): Promise<Response> {
    const { org, st } = b;
    const key = c.env.FORM_TOKEN_KEY;
    const host = new URL(c.req.url).hostname;
    if (!usableKey(key, host) || !usableKey(c.env.RATE_LIMIT_KEY, host)) {
      return timeList(c, t, b, fromOf(org, st, startAt), MESSAGES.closed, 503);
    }
    const token = await issueFormToken(
      key,
      { orgId: org.id, sessionTypeId: st.id, startAt },
      deps.now(),
    );
    // The form token is in the page: never store it in a shared cache.
    c.header("Cache-Control", "no-store");
    return finish(
      c,
      t,
      () =>
        bookPage(c.get("nonce"), {
          org,
          session: st,
          startAt,
          when: longWhen(startAt, org.tz),
          formToken: token,
          form: extra.form,
          notice: extra.notice,
        }),
      extra.status ?? 200,
    );
  }

  /**
   * Org, session type and engine rows from the path, in one D1 round trip, or null (404). `guess`
   * is the UTC date the page will most likely start on.
   */
  function resolve(c: Ctx, t: Timing, guess: string): Promise<Bookable | null> {
    const db = database(c.env);
    return loadBookable(
      db,
      c.req.param("org") ?? "",
      c.req.param("session") ?? "",
      guess,
      deps.now(),
      t,
    );
  }

  /** Whether `startAt` is offered now, over the 14 days from its local date. */
  async function offered(c: Ctx, t: Timing, b: Bookable, startAt: number) {
    const from = fromOf(b.org, b.st, startAt);
    const loaded = await slotsAt(database(c.env), b, from, deps.now(), t);
    return {
      from,
      calendar: loaded.calendar,
      slot: loaded.slots.find((s) => s.startAt === startAt),
    };
  }

  return (
    new Hono<AppEnv>()
      // GET /b/{token}: the booker's private page. Constant work: the token is always hashed and
      // looked up, whatever its shape, and only a 22-character token that matches is shown.
      .get("/b/:token", async (c) => {
        const t: Timing = { db: 0, avail: 0 };
        c.header("Cache-Control", "no-store");
        c.header("X-Robots-Tag", "noindex");
        const token = c.req.param("token");
        const hash = await sha256Hex(token);
        const start = performance.now();
        const bk = await getBookingByTokenHash(hash, database(c.env));
        t.db += performance.now() - start;
        if (!bk || !TOKEN.test(token)) {
          c.set("dbMs", t.db);
          return c.notFound();
        }
        return finish(c, t, () =>
          bookingPage(c.get("nonce"), {
            org: {
              name: bk.orgName,
              slug: bk.orgSlug,
              themePrimary: bk.themePrimary,
              themeBg: bk.themeBg,
              themeText: bk.themeText,
            },
            // DM5: a hold past its expiry is expired, whether or not a job has marked it yet.
            status:
              bk.status === "held" && (bk.holdExpiresAt ?? 0) <= deps.now() ? "expired" : bk.status,
            sessionName: bk.sessionName,
            minutes: bk.minutes,
            when: longWhen(bk.startAt, bk.orgTz),
            locationName: bk.locationName,
            locationAddress: bk.locationAddress,
            athleteFirstName: bk.athleteFirstName,
            priceCents: bk.priceCentsSnapshot,
            currency: bk.currency,
          }),
        );
      })

      // GET /{org}?page=: 20 session types per page.
      .get("/:org", async (c) => {
        const t: Timing = { db: 0, avail: 0 };
        const slug = c.req.param("org");
        // A slug that cannot be an organization's (reserved, P6, or malformed) is not looked up.
        if (!checkSlug(slug).ok) return c.notFound();
        const p = c.req.query("page") ?? "1";
        const page = /^[1-9]\d{0,3}$/.test(p) ? Number(p) : 1;
        // One D1 round trip (C3): the organization and its page of session types.
        const start = performance.now();
        const { org, rows, hasNext } = await loadOrgPage(slug, page, database(c.env));
        t.db += performance.now() - start;
        if (!org) return c.notFound();
        return finish(c, t, () => orgPage(c.get("nonce"), { org, types: rows, page, hasNext }));
      })

      // GET /{org}/{session}?from=: 14 days of starts.
      .get("/:org/:session", async (c) => {
        const t: Timing = { db: 0, avail: 0 };
        const asked = c.req.query("from");
        const utcToday = utcDate(deps.now());
        // The page starts on `from` when it is a date from today on, else on today.
        const guess = asked && isDate(asked) && asked >= utcToday ? asked : utcToday;
        const found = await resolve(c, t, guess);
        if (!found) return c.notFound();
        const today = localDate(deps.now(), found.org.tz);
        const from = clampFrom(asked, today, found.st.maxDaysAhead);
        return timeList(c, t, found, from);
      })

      // GET /{org}/{session}/book?start=: the chosen time, checked again, and the form.
      .get("/:org/:session/book", async (c) => {
        const t: Timing = { db: 0, avail: 0 };
        const startAt = parseStart(c.req.query("start"));
        if (startAt === null) return c.notFound();
        // The list around a start begins on the start's local date: guess its UTC date.
        const found = await resolve(c, t, utcDate(startAt));
        if (!found) return c.notFound();
        const { org, st } = found;
        // WP7 books free sessions only (WP11 adds payment): a paid type gets the notice, no form.
        if (st.priceCents > 0) {
          return timeList(c, t, found, fromOf(org, st, startAt), MESSAGES.paid);
        }
        const check = await offered(c, t, found, startAt);
        if (!check.slot) return timeList(c, t, found, check.from, MESSAGES.gone);
        return bookForm(c, t, found, startAt);
      })

      // POST /{org}/{session}/book: PLAN 8.2, then 303 to /b/{token} (P5).
      .post("/:org/:session/book", async (c) => {
        const t: Timing = { db: 0, avail: 0 };
        c.header("Cache-Control", "no-store");
        if (crossSite((n) => c.req.header(n), c.req.url)) return c.text("Forbidden", 403);
        const body = await c.req.parseBody();
        const startAt = parseStart(body.start);
        if (startAt === null) return c.notFound();
        const found = await resolve(c, t, utcDate(startAt));
        if (!found) return c.notFound();
        const { org, st } = found;
        const text = (n: string) => (typeof body[n] === "string" ? (body[n] as string) : "");

        const formKey = c.env.FORM_TOKEN_KEY;
        const rateKey = c.env.RATE_LIMIT_KEY;
        const host = new URL(c.req.url).hostname;
        if (!usableKey(formKey, host) || !usableKey(rateKey, host)) {
          return timeList(c, t, found, fromOf(org, st, startAt), MESSAGES.closed, 503);
        }
        const binding = { orgId: org.id, sessionTypeId: st.id, startAt };
        if (!(await checkFormToken(formKey, body._token, binding, deps.now()))) {
          return timeList(c, t, found, fromOf(org, st, startAt), MESSAGES.expired, 403);
        }

        // Step 1: validate (the honeypot first).
        const input = Object.fromEntries(FIELDS.map((n) => [n, text(n)])) as Record<
          FieldName,
          string
        >;
        const checked = checkBooker(input);
        if (!checked.ok) {
          const errors = "errors" in checked ? checked.errors : {};
          const notice = "errors" in checked ? undefined : MESSAGES.retry;
          return bookForm(c, t, found, startAt, {
            form: { values: echo(input), errors },
            notice,
            status: 400,
          });
        }
        // WP7 books free sessions only: a paid type is refused before any hold is made (WP11).
        if (st.priceCents > 0) {
          return timeList(c, t, found, fromOf(org, st, startAt), MESSAGES.paid, 409);
        }

        // The start must still be offered (the rules, overrides and claims may have changed).
        const check = await offered(c, t, found, startAt);
        if (!check.slot) return timeList(c, t, found, check.from, MESSAGES.gone, 409);

        const networks = await networkHashes(
          rateKey,
          clientIp((n) => c.req.header(n)),
        );
        const result = await bookFree(
          database(c.env),
          flow,
          org,
          st,
          startAt,
          checked.value,
          networks,
          check.calendar,
          t,
        );
        if (result.ok) {
          c.set("dbMs", (c.get("dbMs") ?? 0) + t.db);
          return c.redirect(`/b/${result.token}`, 303);
        }
        const form = { values: echo(input), errors: {} };
        switch (result.reason) {
          case "conflict":
          case "taken":
            // The rows in `found` were read before another booker won this time: read again, so
            // the list no longer offers it. One more round trip, on this failure page only.
            return timeList(c, t, found, check.from, MESSAGES.taken, 409, true);
          case "calendar-unavailable":
            return bookForm(c, t, found, startAt, {
              form,
              notice: MESSAGES.calendar,
              status: 503,
            });
          case "network-limit":
            return bookForm(c, t, found, startAt, {
              form,
              notice: MESSAGES.network,
              status: 429,
            });
          case "wide-network-limit":
            return bookForm(c, t, found, startAt, { form, notice: MESSAGES.wide, status: 429 });
          case "email-limit":
            return bookForm(c, t, found, startAt, { form, notice: MESSAGES.email, status: 429 });
          case "email-upcoming-limit":
            return bookForm(c, t, found, startAt, {
              form,
              notice: MESSAGES.upcoming,
              status: 429,
            });
        }
      })
  );
}
