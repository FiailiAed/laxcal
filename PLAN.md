# LAXCAL build plan (agent format)

version: 1.10
date: 2027-01-01
status: approved by Colin 2026-11-16
human_source: https://claude.ai/artifact/P59zhYajuzM7sxXJ1Tiy56
audience: LLM agents. Every rule here is binding. If two rules conflict, the lower section number wins and the Director reports the conflict.

## 0. How to read this file

- MUST, MUST NOT, NEVER are hard rules. A change that breaks one fails review.
- IDs (C1, D3, WP7, AC-7.2) are stable. Cite them in briefs, commits and reviews.
- "HUMAN" means Colin does it. Agents prepare, then stop and ask.
- Anything not specified here is out of scope for v1. Do not add it. Ask the Director.

## 1. Product

LAXCAL is free booking software for lacrosse training companies at laxcal.co. A trainer connects Google Calendar, defines session types and hours, and shares a link. A booker (usually a parent) picks a time, pays the trainer through Stripe, and manages the booking from a private link. LAXCAL is a loss leader for 1822's business tools.

Actors:
- booker: no account. Identified by a private booking token.
- trainer: signs in with Google. Belongs to one or more organizations.
- owner: a trainer with the owner role in an organization.
- admin: 1822 staff. Email allowlist in a Worker secret.

## 2. Ownership and legal rules

- O1. Owner of code and product: 1822 LACROSSE LLC.
- O2. Builder: Colin, for "c4studio LLC (in formation)". NEVER write a contract, terms, license grant, copyright line or account signup in c4studio's name.
- O3. Copyright line in source files: `Copyright 1822 LACROSSE LLC`.
- O4. No LICENSE file until D5 is decided. The repo is public (D23).
- O5. Legal text (privacy, terms, consent wording) comes from the Savacool & Sons project. Agents MUST use the placeholder `[[LEGAL: <name>]]` and MUST NOT draft legal text.
- O6. Stripe platform account, Google Cloud projects and the laxcal.co domain MUST be in 1822's name. Creating them is HUMAN.

## 3. Hard constraints

- C1. Every HTML response, with inlined CSS and script, is at most 14,000 bytes after Brotli (quality 4, the level Cloudflare sends, D24). CI warns above 12,000. CI also reports the size at Brotli quality 11 (report only).
- C2. Largest Contentful Paint is at most 1,000 ms under Lighthouse default mobile throttling. Cumulative Layout Shift is 0.
- C3. Server time is at most 100 ms at p95. Budget: routing 5, D1 60 (at most 3 queries per page render), availability 10, render 10, headroom 15.
- C4. Every page works with JavaScript disabled. Forms and links do all the work.
- C5. No client framework, no external stylesheet, no external script, no web font, no third-party tracker. System font stack only.
- C6. Optional inline script is at most 1,000 bytes after Brotli, and only enhances.
- C7. Page renders MUST NOT call Google, Stripe or Resend. Only form posts, webhooks and jobs may.
- C8. The only image on a page is the organization logo: at most 10 kB, explicit width and height, `loading="lazy"`.
- C9. If a page cannot fit C1, page the data. NEVER raise the limit.
- C10. Pages hosted by Stripe or Google are exempt from C1 to C6.

## 4. Decisions

| id | decision | status |
| --- | --- | --- |
| D1 | Stack in section 5 | decided |
| D2 | Stripe Connect direct charges on the trainer's account. Trainer is merchant of record. No application fee | decided |
| D3 | Stripe's processing fee is deducted from the trainer's payout. The booker pays the listed price only | default, proceed per Colin 2026-11-16, pending legal |
| D4 | Repo name `laxcal`, private, on Colin's GitHub account for now | decided 2026-11-16 |
| D5 | License | undecided. See O4 |
| D6 | `session_types.capacity` exists and may exceed 1 | decided 2026-11-16 |
| D7 | Default cancel cutoff 12 hours. Full refund before cutoff, none after. Trainer cancel always refunds in full | decided |
| D8 | Booker is not added as a Google Calendar guest. LAXCAL sends its own email and .ics | decided |
| D9 | LAXCAL is the record of bookings. Google edits never cancel or refund | decided |
| D10 | Brand for 1822's own organization: #1BB1A7, #FFFFF9, #001822. Each organization sets its own theme | decided |
| D11 | Every public page carries a "Powered by LAXCAL" footer link | decided |
| D12 | No SMS in v1 | decided |
| D13 | The C1 limit stays 14,000 bytes at Brotli quality 11. `scripts/budget.ts` also reports each page at quality 4 without failing. At G1 the Director measures real bytes on staging and Colin decides whether to tighten | decided 2026-11-16 |
| D14 | Cloudflare has no built-in automatic rollback. The R3 rollback triggers are scripted in `deploy.yml` | decided 2026-11-16 |
| D15 | Worker tests use `@cloudflare/vitest-plugin` (the renamed `@cloudflare/vitest-pool-workers`) with Vitest 4.1 or later | decided 2026-11-16 |
| D16 | WP1 starts before the Cloudflare account exists. Its pull request is not merged until AC-1.4 is shown | decided 2026-11-16 |
| D17 | The license allowlist check (section 12, check 9) allows LGPL-2.1 and LGPL-3.0 licenses for packages that are dev-only in `package-lock.json`. Packages that ship in the Worker keep the strict allowlist | decided 2026-11-16 |
| D18 | The `FiailiAed` GitHub account moves to GitHub Pro so the private repo has environments, environment secrets and branch protection. HUMAN | decided 2026-11-16 |
| D19 | GitHub offers no required reviewers on a private personal repo. R3's approval is instead: the production job's first step fails unless `github.triggering_actor` is `FiailiAed`, and the `production` environment deploys from `main` only | decided 2026-11-16 |
| D20 | Agents push and open pull requests from a second GitHub account, so Colin can approve them. Creating it is HUMAN. Until it exists, the Review agent's verdict is a comment and Colin merges by hand | decided 2026-11-16 |
| D21 | CODEOWNERS also requires Colin on `scripts/`, `package.json`, `CODEOWNERS` and the check config files: `wrangler.jsonc`, `tsconfig.json`, `biome.json`, `vitest.config.ts`, `playwright.config.ts`, `lighthouserc.cjs`, `.gitleaks.toml` | decided 2026-11-16 |
| D22 | Until laxcal.co is registered (H0.1), staging runs on its `workers.dev` address instead of staging.laxcal.co. The staging smoke test reads the URL from the deploy, not from a fixed name. Production is unchanged: laxcal.co only, no `workers.dev` | decided 2026-12-30 |
| D23 | The repo is public (Colin, 2026-12-30). This replaces D18: environments, environment secrets, branch protection and required reviewers are free on public repos. The D19 gate stays, and the `production` environment also gets Colin as required reviewer (HUMAN). There is still no LICENSE file (O4) | decided 2026-12-30 |
| D24 | C1 is judged at Brotli quality 4, the level Cloudflare sends. Measured on staging at G1: for `/`, CI q4 1,083 bytes and Cloudflare Brotli 1,082. The limit stays 14,000 and q11 becomes report only. This replaces the q11 rule in D13. Chrome receives zstd, about 13% larger than q4 (1,219 bytes for `/`); re-measure at WP7 | decided 2026-12-31 |
| D25 | WP4's security review ran on claude-opus-5-5 instead of claude-fable-5-2, because Fable was out of usage credits (Colin: "Use Opus instead"). It was a fresh session, separate from the WP4 Review agent, and returned SECURITY APPROVE. Later `sec: true` packages go back to claude-fable-5-2 unless Colin decides otherwise | decided 2026-12-31 |
| D26 | `availability_overrides` has no `tz` column. An override's `start_local` and `end_local` are wall time in the organization's `tz`, even when a weekly rule uses another zone. The hours pages label them that way, and WP6 MUST read them that way | decided 2027-01-01 |
| D27 | Locations belong to the organization. For now any member (owner or trainer) may create, edit and delete them. A later work package scopes permissions for trainers who are not owners | decided 2027-01-01 |
| D28 | At most 50 locations per organization and 50 running weekly rules per trainer, so list pages stay inside C1 | decided 2027-01-01 |
| D29 | When an `open` and a `closed` override overlap, `closed` wins. To open only part of a day, a trainer closes the rest of it. The hours page says so | decided 2027-01-01 |
| D30 | On the day clocks go back, a start whose wall time occurs twice is offered only at its first occurrence (PLAN 8.1 step 3). Offering both, labelled by zone abbreviation, is out of scope for v1 | decided 2027-01-01 |
| D31 | `end_local` may be `24:00` (the schema already allows it). The hours forms accept `24:00` as an end time, not as a start. Small WP5 follow-up | decided 2027-01-01 |
| D32 | Two tables beyond section 7, added by WP7 in `0002_booking_flow.sql` (additive, DM6): `hold_rate_log` (SEC5 per-network hold count; stores only an HMAC of the IPv4 address or IPv6 /64 under secret `RATE_LIMIT_KEY`, rows older than 1 hour deleted in the same batch) and `booking_effects` (S2 ledger: each booking's owed effects written `pending` in the same batch as the state change, run in order, a stale `running` row taken over after 300 s). The booking form is protected by an HMAC form token under secret `FORM_TOKEN_KEY` (1 hour, bound to organization, session type and start) plus an Origin check. The retention job MUST delete a booking's `booking_effects` rows before the booking | decided 2027-01-01 |
| D33 | A free booking the booker cancels ends `cancelled` with no refund effect; only paid bookings go on to `refunded` (8.3). SEC5's 10 holds per IP per hour is a rolling hour counting successful holds; limiting failed attempts is left to WP13 or WP16 | decided 2027-01-01 |
| D34 | AC-7.6 (`tests/e2e/booking.spec.ts`) and `tests/e2e/setup.spec.ts` seed the local D1, so CI check 6 (run against the preview) skips them. Until a CI step runs them against local `wrangler dev`, their evidence is local Playwright output recorded in the pull request | decided 2027-01-01 |
| D35 | WP7's security review ran on claude-opus-5-5 instead of claude-fable-5-2, because Fable was out of usage credits (Colin: "Use Opus"). It was a fresh session, separate from the Code and Review agents. Its medium finding (free bookings filling every slot) and low findings were fixed in the same pull request: at most 4 upcoming bookings per email per organization, the SEC5 limit of 2 live holds per email now counted per organization (SEC4 scoping), at most 30 holds per hour per IPv6 /48 (HMAC in `hold_rate_log.wide_hash`, migration 0003) besides 10 per /64 or IPv4 address, stricter name and email checks, keys under 32 characters refused and the public placeholder accepted only on localhost. Before public launch: a Cloudflare rate-limiting rule on booking POSTs (failed attempts are not counted, D33) and a per-recipient daily email cap in WP8 | decided 2027-01-01 |

The payments adapter (section 9.4) MUST hide the charge type so D2 can change without touching routes.

## 5. Stack

- language: TypeScript, `strict: true`, no `any` in `src/`
- runtime: Cloudflare Workers (one Worker), Wrangler
- router and templates: Hono, `hono/jsx` server-side only
- data: Cloudflare D1, plain SQL migrations in `migrations/`, typed query functions in `src/db/`
- background: Cron Triggers, Cloudflare Queues
- auth: Google OpenID Connect handled in the Worker. No auth vendor
- calendar: Google Calendar API v3 behind `CalendarProvider`
- payments: Stripe API over `fetch` behind `PaymentProvider`. No Stripe SDK in the bundle unless it runs in Workers and review approves
- email: Resend HTTP API behind `EmailProvider`
- tests: Vitest 4.1 or later with `@cloudflare/vitest-plugin` (D15), Playwright, Lighthouse CI, axe
- Node: 22.12 or later, locally and in CI (required by Wrangler 4)
- lint and format: Biome
- CI: GitHub Actions
- forbidden: React, Next.js, Astro, Tailwind, shadcn/ui, Convex, Clerk, PostHog browser script, any ORM, any CSS framework

Colin has not used Cloudflare before. Rules that follow from that:
- CF1. Before using any Cloudflare API, binding or CLI flag, the Research agent MUST confirm it in the current docs at developers.cloudflare.com and record the link in the brief. Do not rely on recalled syntax.
- CF2. WP1 MUST produce `docs/cloudflare-primer.md`: what a Worker, a binding, D1, a Cron Trigger and a Queue are, and the 8 Wrangler commands this repo uses. Maximum 600 words.
- CF3. All Cloudflare-specific code lives in `src/platform/`. Route, domain and template code MUST NOT import Cloudflare types directly.

## 6. Repo layout

```
src/
  index.ts            Worker entry: fetch, scheduled, queue
  platform/           Cloudflare bindings, env typing, crypto, rate limit
  routes/public/      / /privacy /terms /{org} /{org}/{session} /{org}/{session}/book /b/{token}
  routes/app/         /login /app /app/start /app/bookings /app/sessions /app/hours /app/settings
  routes/admin/       /admin
  routes/system/      /auth/google/callback /webhooks/stripe /webhooks/google /healthz
  domain/             availability.ts claim.ts booking-states.ts policy.ts time.ts  (pure, no I/O)
  db/                 one file per table group. Every trainer-facing query takes orgId
  providers/          calendar/ payments/ email/  (interface + one implementation each + a fake)
  views/              layout.tsx, components, one file per page
  styles/base.css     the only stylesheet, inlined at build
  jobs/               hold-cleanup calendar-sync watch-renewal reminders connection-check retention reconcile
migrations/           0001_init.sql ...
tests/unit/ tests/property/ tests/e2e/ tests/fixtures/
scripts/              budget.ts trace-booking.ts check-migrations.ts
docs/                 ARCHITECTURE.md decisions/ states.md tour.md runbook.md cloudflare-primer.md explainers/
.github/workflows/    ci.yml deploy.yml
CODEOWNERS
```

## 7. Data model

Conventions: text primary keys (random, 16 bytes, base32). Instants are INTEGER unix seconds in UTC. Money is INTEGER cents plus `currency`. Every table has `created_at`. Foreign keys are enforced.

```sql
organizations(id, slug UNIQUE, name, tz, theme_primary, theme_bg, theme_text, logo_key,
  cancel_cutoff_hours DEFAULT 12, refund_rule DEFAULT 'full_before_cutoff',
  stripe_account_id, stripe_charges_enabled DEFAULT 0, marketing_consent_at, created_at)
users(id, google_sub UNIQUE, email, name, created_at)
memberships(org_id, user_id, role CHECK(role IN ('owner','trainer')), PRIMARY KEY(org_id,user_id))
auth_sessions(token_hash PRIMARY KEY, user_id, expires_at, created_at)
calendar_connections(id, user_id, provider DEFAULT 'google', refresh_token_enc, key_version,
  status CHECK(status IN ('ok','needs_reconnect')), last_sync_at, broken_since, created_at)
calendars(id, connection_id, provider_calendar_id, name, checks_conflicts, receives_bookings,
  sync_token, watch_channel_id, watch_token_hash, watch_expires_at)
busy_blocks(id, calendar_id, provider_event_id, start_at, end_at, title, is_laxcal,
  UNIQUE(calendar_id, provider_event_id))
locations(id, org_id, name, address)
session_types(id, org_id, trainer_id, slug, name, minutes, price_cents, currency DEFAULT 'usd',
  capacity DEFAULT 1, location_id, buffer_before_min DEFAULT 0, buffer_after_min DEFAULT 0,
  min_notice_hours DEFAULT 12, max_days_ahead DEFAULT 60, active DEFAULT 1, UNIQUE(org_id, slug))
availability_rules(id, trainer_id, weekday, start_local, end_local, tz, valid_from, valid_to)
availability_overrides(id, trainer_id, local_date, start_local, end_local, kind CHECK(kind IN ('open','closed')))
occurrences(id, session_type_id, trainer_id, start_at, end_at, capacity,
  UNIQUE(session_type_id, trainer_id, start_at))
slot_claims(trainer_id, cell_start, occurrence_id, PRIMARY KEY(trainer_id, cell_start))
bookings(id, occurrence_id, org_id, status, booker_name, booker_email, booker_phone, athlete_first_name,
  manage_token_hash UNIQUE, hold_expires_at, price_cents_snapshot, currency, policy_snapshot_json,
  stripe_session_id, stripe_payment_intent_id, google_event_id, needs_attention DEFAULT 0,
  needs_attention_reason, created_at, confirmed_at, cancelled_at)
payments(id, booking_id, amount_cents, currency, status, refunded_cents DEFAULT 0,
  stripe_payment_intent_id, stripe_refund_id, created_at)
webhook_events(provider, event_id, received_at, PRIMARY KEY(provider, event_id))
email_log(id, booking_id, template, recipient, provider_message_id, status, created_at)
events(id, at, org_id, name, visitor_id, props_json)
audit_log(id, at, actor, action, target, detail_json)
```

Rules:
- DM1. `start_local` and `end_local` are 'HH:MM' wall time in `tz` (IANA). NEVER store availability rules in UTC.
- DM2. `bookings.status` is one of: held, confirmed, expired, cancelled, refunded.
- DM3. `events` MUST NOT contain booker name, email or phone.
- DM4. `busy_blocks.title` is shown only to the owning trainer.
- DM5. A "live" booking is `confirmed`, or `held` with `hold_expires_at > now`. Every query that counts seats or checks claims uses this definition. Correctness MUST NOT depend on a job having run.
- DM6. Schema changes are additive first: add in release N, use in N+1, drop in N+2.

## 8. Core algorithms

### 8.1 Availability engine (`src/domain/availability.ts`)

Pure function. No database, no network, no `Date.now()` (take `now` as input).

Input: rules, overrides, busy blocks, occurrences with live seat counts, session type, range start, range end, now.
Output: `{ startAt, seatsLeft }[]` sorted ascending.

Steps:
1. Expand rules into local windows for each local date in range. Apply `valid_from` and `valid_to`.
2. Apply overrides: `closed` removes time, `open` adds time.
3. Convert windows to UTC using `tz` and the date. Handle DST gaps and overlaps: a wall time that does not exist is skipped, a wall time that occurs twice uses the first.
4. Generate candidate starts on a 15 minute grid such that start plus minutes fits in the window.
5. Drop starts earlier than now plus `min_notice_hours` or later than now plus `max_days_ahead`.
6. Compute the claim interval: start minus `buffer_before_min` to end plus `buffer_after_min`. Drop starts whose claim interval overlaps a busy block with `checks_conflicts`, or overlaps cells claimed by a live occurrence of a different (session type, start).
7. Add existing live occurrences of this session type with `seatsLeft > 0`, even if rules changed since.

### 8.2 Slot claim (`src/domain/claim.ts` plus `src/db/claims.ts`)

Invariant I1: for one trainer, no 15 minute cell is claimed by two occurrences that each have a live booking.
Invariant I2: live bookings on an occurrence never exceed its capacity.

Procedure on POST `/{org}/{session}/book`:
1. Validate input and rate limits (section 11).
2. Call `CalendarProvider.freeBusy` for the claim interval. On conflict, re-render the time list with a notice. On provider error or timeout over 3 s, proceed if the connection status is `ok` and `last_sync_at` is under 20 minutes old, otherwise refuse with a retry message.
3. Run one D1 batch (a transaction):
   a. Delete `slot_claims` rows in the claim interval whose occurrence has no live booking.
   b. Insert the occurrence if absent.
   c. Insert one `slot_claims` row per cell for this occurrence. A primary key conflict with a different occurrence MUST abort the batch.
   d. Insert the booking with status `held` and `hold_expires_at = now + 600`, guarded by a subquery that counts live bookings below capacity.
4. If the batch aborted or step d inserted 0 rows, write nothing and re-render the time list with a notice.
5. Free session: transition to confirmed. Paid session: create a Checkout Session and redirect with 303.

The Plan agent chooses the exact SQL. It MUST be proven by AC-7.4.

### 8.3 Booking state machine (`src/domain/booking-states.ts`)

| from | event | to | effects |
| --- | --- | --- | --- |
| none | claim succeeded | held | paid: create Checkout Session on the connected account with `expires_at = now + 1800` |
| held | free session | confirmed | write calendar event, send emails |
| held | `checkout.session.completed` | confirmed | record payment, write calendar event, send emails |
| held | hold expired | expired | call Stripe expire on the session |
| expired | late `checkout.session.completed`, claim retried and succeeded | confirmed | same as confirmed |
| expired | late `checkout.session.completed`, claim failed | refunded | full refund, email `late_payment_refunded` |
| confirmed | booker cancels before cutoff | cancelled then refunded | refund per `policy_snapshot_json`, delete calendar event, emails |
| confirmed | booker cancels after cutoff | cancelled | delete calendar event, emails |
| confirmed | trainer cancels | cancelled then refunded | full refund always |
| confirmed | reschedule before cutoff | confirmed | claim new slot first, then release old. No new charge at equal price. Different price is refused in v1 |

Rules:
- S1. Transitions are a pure function `(state, event) -> { state, effects[] }`. A separate runner executes effects.
- S2. Every effect is idempotent and keyed by booking ID plus effect name.
- S3. A calendar write that fails is queued for retry. After 3 failures set `needs_attention = 1` and email the trainer. The booking stays confirmed.
- S4. Stripe minimum Checkout expiry is 30 minutes, so the 10 minute hold is enforced by LAXCAL and by calling the expire endpoint.

## 9. Interfaces

### 9.1 Pages

All obey C1 to C8. `budget` is the worst-case fixture CI must render.

| route | actor | content | budget fixture |
| --- | --- | --- | --- |
| GET `/` | public | what LAXCAL is, sign-in link | static |
| GET `/privacy`, `/terms` | public | `[[LEGAL: privacy]]`, `[[LEGAL: terms]]` | paged if over budget |
| GET `/{org}` | booker | logo, name, session types (name, minutes, price, location) | 20 session types |
| GET `/{org}/{session}?from=` | booker | 14 days of starts as a day list with time links, time zone label, previous and next | 14 days, 40 starts per day |
| GET `/{org}/{session}/book?start=` | booker | chosen time, price, cancel policy, form: name, email, phone, athlete first name | longest policy text |
| POST `/{org}/{session}/book` | booker | section 8.2 | none |
| GET `/b/{token}` | booker | status, time, location, .ics link, cancel, reschedule, message the coach | confirmed booking |
| POST `/b/{token}/cancel`, `/reschedule`, `/message` | booker | state machine, contact relay | none |
| GET `/login` | trainer | Google sign-in link | static |
| GET `/app/start` | trainer | steps: organization, first session type, hours, calendar, then optional Stripe | each step |
| GET `/app?week=` | trainer | week grid. Open slots dashed border, bookings filled, own events muted | 60 events in one week |
| GET `/app/bookings?page=` | trainer | 25 per page, needs attention first | 25 rows |
| GET `/app/sessions`, `/app/hours`, `/app/settings` | trainer or owner | lists and forms | 20 rows |
| POST `/app/day/{date}/cancel` | trainer | bulk cancel with full refunds, confirm step first | none |
| GET `/admin` | admin | weekly counts: sign-ups, calendar connected, Stripe connected, first booking, paid bookings | 26 weeks |

Page rules:
- P1. Every public page sets `<title>`, description, `og:title`, `og:description`, and `og:image` when a logo exists.
- P2. Organization theme is three CSS variables in a `<style>` block in the head. Saving a theme MUST fail if text on background contrast is below 4.5:1.
- P3. Booker pages use a day list with time links, not a grid.
- P4. Every time shown carries its time zone abbreviation.
- P5. Every POST uses a CSRF token and answers with 303 on success.
- P6. Slugs `app`, `admin`, `b`, `login`, `auth`, `webhooks`, `healthz`, `privacy`, `terms`, `static` are reserved and cannot be organization slugs.

### 9.2 System endpoints

| route | purpose | guard |
| --- | --- | --- |
| GET `/auth/google/callback` | finish sign-in or calendar connect | state, PKCE, nonce |
| POST `/webhooks/stripe` | `checkout.session.completed`, `checkout.session.expired`, `charge.refunded`, `charge.dispute.created`, `account.updated` | Stripe signature, `webhook_events` insert first, 200 on duplicate |
| POST `/webhooks/google` | calendar change notice | channel ID lookup, constant-time token compare |
| GET `/b/{token}/ics` | calendar file | token |
| GET `/healthz` | 200 when D1 answers `SELECT 1` | none |

### 9.3 CalendarProvider

```ts
interface CalendarProvider {
  freeBusy(conn, calendarIds, startAt, endAt): Promise<Interval[]>
  createEvent(conn, calendarId, event): Promise<{ id: string }>
  updateEvent(conn, calendarId, eventId, event): Promise<void>
  deleteEvent(conn, calendarId, eventId): Promise<void>
  subscribe(conn, calendarId): Promise<{ channelId: string; expiresAt: number }>
  listCalendars(conn): Promise<CalendarInfo[]>
  syncChanges(conn, calendarId, syncToken?): Promise<{ changes: BusyChange[]; nextSyncToken: string; fullResync: boolean }>
}
```

Google scopes: `openid email profile` at sign-in. `https://www.googleapis.com/auth/calendar.events` and `https://www.googleapis.com/auth/calendar.calendarlist.readonly` at calendar connect. NEVER request a broader scope.
On `invalid_grant`: set status `needs_reconnect`, set `broken_since`, email the trainer.
On a rejected sync token: full resync of the next 60 days.
A LAXCAL event changed or deleted in Google: set `needs_attention` on the booking and email the trainer (D9).

### 9.4 PaymentProvider

```ts
interface PaymentProvider {
  onboardingLink(org): Promise<string>
  accountStatus(org): Promise<{ chargesEnabled: boolean }>
  createCheckout(booking, org, urls): Promise<{ sessionId: string; url: string }>
  expireCheckout(org, sessionId): Promise<void>
  refund(payment, org, amountCents): Promise<{ refundId: string }>
  verifyWebhook(rawBody, signatureHeader): Promise<StripeEvent>
}
```

Paid session types cannot be activated until `stripe_charges_enabled = 1`. Free session types (price 0) need no Stripe account.

### 9.5 EmailProvider

`send({ to, replyTo?, subject, html, text, idempotencyKey })`. Templates: `booking_confirmed`, `reminder_24h`, `cancelled`, `refunded`, `rescheduled`, `late_payment_refunded`, `trainer_new_booking`, `trainer_cancelled`, `trainer_needs_attention`, `trainer_calendar_disconnected`, `trainer_message`. Each at most 20 kB HTML with a text part. `trainer_message` is sent from a laxcal.co address with the booker as reply-to.

## 10. Jobs

| job | trigger | action |
| --- | --- | --- |
| hold-cleanup | cron, every minute | expire Stripe sessions for dead holds, mark `expired`, delete dead claims |
| calendar-sync | queue message per Google notice, plus cron every 15 minutes | `syncChanges`, update `busy_blocks` |
| watch-renewal | cron, daily | renew channels expiring within 48 hours |
| reminders | cron, every 5 minutes | send `reminder_24h` once per booking |
| connection-check | cron, hourly | detect dead connections. After 24 hours broken, paid booking for that trainer is paused and the public page says so |
| retention | cron, daily | delete `held` and `expired` bookings older than 7 days, `events` older than 13 months |
| reconcile | cron, daily | compare confirmed paid bookings with Stripe payments. Any mismatch sets `needs_attention` and emails the admin |

Every job is idempotent and safe to run twice at once.

## 11. Security

- SEC1. Google refresh tokens are encrypted with AES-GCM (WebCrypto). Key in secret `TOKEN_KEY_V<n>`. `key_version` stored per row.
- SEC2. Session cookie: `__Host-` prefix, HttpOnly, Secure, SameSite=Lax, 30 days. Store only the SHA-256 of the token.
- SEC3. Booking tokens: 128 random bits, base64url. Store only the SHA-256.
- SEC4. Every trainer-facing `src/db` function takes `orgId` as its first argument and filters by it. Routes MUST NOT write SQL.
- SEC5. Rate limits: 10 holds per IP per hour, 2 live holds per email, 5 contact messages per booking per day, 10 sign-in starts per IP per hour. Contact and booking forms include a honeypot field.
- SEC6. All output is escaped by the template layer. No raw HTML helper outside `views/layout.tsx`.
- SEC7. Response headers on every page: a Content-Security-Policy with `default-src 'none'` and nonces for the inline style and script, `Referrer-Policy: same-origin`, `X-Content-Type-Options: nosniff`, and `Server-Timing` with route, db, avail, render.
- SEC8. Secrets exist only in Wrangler secrets and GitHub environment secrets. NEVER in the repo, logs, fixtures or test output.
- SEC9. Agents NEVER hold production secrets and NEVER run a production deploy or a production migration.
- SEC10. Logs MUST NOT contain tokens, booker email or phone.

## 12. CI/CD

Environments: local, preview (per pull request), staging (staging.laxcal.co; its `workers.dev` address until H0.1, D22), production (laxcal.co). Stripe test mode everywhere except production. Two Google Cloud projects: development (testing status) and production (published).

Pull request checks, in order. All required.
1. `tsc --noEmit`, `biome check`
2. gitleaks
3. Vitest unit and property tests. Coverage of `src/domain/` at least 95% lines and branches
4. `scripts/check-migrations.ts`: all migrations apply to an empty D1 and to the current staging schema, and no migration drops a column that `src/` reads
5. `scripts/budget.ts`: render every route in section 9.1 with its fixture, Brotli 4 (D24), fail above 14,000 bytes, post a size table with the delta from main as a pull request comment
6. Playwright against the preview deploy, each spec run with JavaScript on and off
7. axe on every page. Fail on serious or critical
8. Lighthouse CI on the preview. Fail if LCP is above 1,000 ms or CLS is above 0
9. `npm audit --audit-level=high` and a license allowlist check
10. Review agent approval

Merge and release:
- R1. `CODEOWNERS` requires Colin on `src/providers/payments/`, `src/routes/system/`, `src/platform/crypto*`, `src/domain/claim.ts`, `src/domain/booking-states.ts`, `migrations/`, `.github/`, and the paths in D21.
- R2. Merge to `main`: apply migrations to staging, deploy staging, run the smoke spec.
- R3. Production: GitHub environment `production`, limited to `main`, started only by Colin (enforced per D19). Apply migrations, then a gradual deployment at 10% for 10 minutes, then 100%. Automatic rollback if the error rate exceeds 1% or p95 server time exceeds 150 ms, scripted in `deploy.yml` (D14).
- R4. Pull requests from forks run checks 1 to 5 only.
- R5. A red `main` stops all other work.
- R6. Commit format: `<type>(WP<n>): <summary>`. One work package per branch, named `wp<n>-<slug>`.

## 13. Work packages

Fields: `model` is the Code agent model. `review` is the Review agent model. `sec` true means a security review by claude-fable-5-2 is required before merge. `human` lists what Colin must do first.

Models: `claude-fable-5-2` (Director, security review), `claude-opus-5-5` (Plan agent, hard code, review), `claude-sonnet-5-5` (standard code, research, test writing), `claude-haiku-5-5` (mechanical checks).

### WP0 Setup (phase 0, HUMAN)
- H0.1 Register laxcal.co on Cloudflare Registrar in 1822's name.
- H0.2 Create the Cloudflare account, the Stripe platform account and two Google Cloud projects in 1822's name.
- H0.3 Create the private GitHub repo (D4) and grant the agent session access.
- H0.4 Signed subcontract from 1822 to Colin. Tracked in Savacool & Sons.
- Agents may start WP1 to WP3 once H0.3 is done. WP4 needs H0.2. No real trainer data before H0.4.

### WP1 Repo, CI, deploy (phase 1)
model: claude-sonnet-5-5. review: claude-opus-5-5. sec: false. depends: WP0.
- AC-1.1 `npm ci && npm test` passes on a clean clone.
- AC-1.2 `wrangler dev` serves `/healthz` with 200 locally.
- AC-1.3 All 10 checks in section 12 exist. A fixture page of 14,001 bytes fails check 5 and a page of 14,000 passes.
- AC-1.4 Merge to `main` deploys staging. Production deploy requires environment approval.
- AC-1.5 `docs/cloudflare-primer.md` exists and meets CF2. `README.md` lists local setup in at most 5 commands.

### WP2 Layout, CSS, static pages (phase 1)
model: claude-sonnet-5-5. review: claude-opus-5-5. sec: false. depends: WP1.
- AC-2.1 `styles/base.css` is at most 4,000 bytes after Brotli and is inlined by the layout.
- AC-2.2 `/`, `/privacy`, `/terms` render with `[[LEGAL: ...]]` placeholders and pass C1 to C8.
- AC-2.3 Theme variables come from one function `themeStyle(org)`. Contrast below 4.5:1 is rejected.
- AC-2.4 Components exist as functions with fixtures: button, field, notice, day list, time link, week grid cell, pager.
- AC-2.5 SEC7 headers present on every response.

### WP3 Schema and query layer (phase 1)
model: claude-opus-5-5. review: claude-opus-5-5. sec: false. depends: WP1.
- AC-3.1 `0001_init.sql` creates section 7 exactly. Indexes exist for every query in section 9.1.
- AC-3.2 Every trainer-facing query function takes `orgId` first. A lint rule or test fails any SQL string outside `src/db/`.
- AC-3.3 A test proves a query with org A's ID never returns org B's rows, for every table with `org_id`.
- AC-3.4 `tests/fixtures/` builds the worst-case data for each budget fixture in section 9.1.

### WP4 Google sign-in and organization setup (phase 2)
model: claude-opus-5-5. review: claude-opus-5-5. sec: true. depends: WP2, WP3. human: create OAuth clients.
- AC-4.1 Sign-in uses the authorization code flow with PKCE, state and nonce. The ID token signature, issuer, audience and expiry are verified.
- AC-4.2 SEC2 holds. Sign-out deletes the session row.
- AC-4.3 `/app/start` creates an organization, a membership with role owner, and records marketing consent only when the box is ticked. Consent label is `[[LEGAL: marketing consent]]`.
- AC-4.4 Reserved slugs (P6) are rejected.
- AC-4.5 Every `/app` route returns 303 to `/login` without a session.

### WP5 Session types, locations, hours (phase 2)
model: claude-sonnet-5-5. review: claude-opus-5-5. sec: false. depends: WP4.
- AC-5.1 Create, edit and deactivate for session types, locations, rules and overrides, all without JavaScript.
- AC-5.2 A paid session type cannot be activated while `stripe_charges_enabled = 0`. The form says why.
- AC-5.3 Validation: minutes is a multiple of 15 from 15 to 480, capacity from 1 to 100, price from 0 to 100000 cents, start before end.

### WP6 Availability engine (phase 2, hard)
model: claude-opus-5-5. review: claude-opus-5-5. sec: false. depends: WP3.
- AC-6.1 Implements section 8.1 as a pure function with no imports from `platform/`, `db/` or `providers/`.
- AC-6.2 Property tests, at least 2,000 cases each: no returned start overlaps a busy block; no returned start violates notice or horizon; output is sorted and unique; results are identical for any order of inputs.
- AC-6.3 Fixed tests for the two US DST dates in `America/New_York` and for `America/Phoenix`: a 16:00 rule yields 16:00 local on both sides of the change.
- AC-6.4 14 days for one trainer with 200 busy blocks computes in under 10 ms in the Workers test runtime.

### WP7 Public booking flow (phase 2, hard)
model: claude-opus-5-5. review: claude-opus-5-5. sec: true. depends: WP5, WP6.
- AC-7.1 Pages `/{org}`, `/{org}/{session}`, `/{org}/{session}/book`, `/b/{token}` per section 9.1.
- AC-7.2 Free booking reaches `confirmed` and shows `/b/{token}`.
- AC-7.3 Section 8.3 implemented per S1 and S2, with a test for every row of the table and for every undefined (state, event) pair returning an error.
- AC-7.4 Race test: 500 concurrent POSTs across overlapping session types for one trainer. Afterwards I1 and I2 hold, checked by SQL assertions.
- AC-7.5 SEC3 and SEC5 hold. A reused or guessed token returns 404.
- AC-7.6 A Playwright spec completes a free booking on a 390 px viewport with JavaScript off.
- AC-7.7 `scripts/trace-booking.ts` books against local data and prints each step with file and line.

### WP8 Email and .ics (phase 2)
model: claude-sonnet-5-5. review: claude-opus-5-5. sec: false. depends: WP7. human: verify the sending domain, add SPF, DKIM, DMARC.
- AC-8.1 `EmailProvider` with a Resend implementation and a fake. All templates in section 9.5.
- AC-8.2 Sends are idempotent by key. `email_log` records each send.
- AC-8.3 The .ics file validates and carries the correct UTC times and location.

### WP9 Google Calendar adapter (phase 3, hard)
model: claude-opus-5-5. review: claude-opus-5-5. sec: true. depends: WP7.
- AC-9.1 `CalendarProvider` Google implementation and a fake. Scopes exactly as in section 9.3.
- AC-9.2 SEC1 holds. A test decrypts with key version 1 after version 2 is added.
- AC-9.3 Trainer picks calendars that check conflicts and one that receives bookings.
- AC-9.4 Sync handles: incremental token, rejected token with full resync, deleted events, all-day events, events marked free (ignored), recurring events expanded for 60 days.
- AC-9.5 `invalid_grant` leads to `needs_reconnect`, an email, and paid booking paused after 24 hours.
- AC-9.6 Confirmed bookings create an event with booker details in the description and no attendees (D8). Cancel deletes it. Reschedule updates it.
- AC-9.7 A LAXCAL event edited or deleted in Google sets `needs_attention` and does not change booking status (D9).
- AC-9.8 Before coding, Research records the current Google rules for watch channel lifetime, push notification domain verification and sync tokens, with links.

### WP10 Trainer week view (phase 3)
model: claude-sonnet-5-5. review: claude-opus-5-5. sec: false. depends: WP9.
- AC-10.1 `/app?week=` renders open slots (dashed border), bookings (filled), own events (muted), using CSS grid and no script.
- AC-10.2 The 60 event fixture is at most 14,000 bytes.
- AC-10.3 The grid is readable by screen reader as a list of days with events in time order.

### WP11 Stripe Connect and Checkout (phase 4, hard)
model: claude-opus-5-5. review: claude-opus-5-5. sec: true. depends: WP7. human: complete the Stripe platform profile.
- AC-11.1 `PaymentProvider` Stripe implementation and a fake. Direct charges on the connected account. No application fee.
- AC-11.2 Onboarding link flow. `account.updated` sets `stripe_charges_enabled`.
- AC-11.3 Webhook: signature verified against the raw body. `webhook_events` insert happens first. A duplicate returns 200 and does nothing.
- AC-11.4 Test matrix in Stripe test mode: pay; abandon; pay late with slot free; pay late with slot taken (auto refund); duplicate webhook; webhook before redirect; redirect before webhook.
- AC-11.5 The success page reads booking state from D1 only. It never trusts query parameters.
- AC-11.6 Before coding, Research records with links: the current Connect account configuration for "Stripe handles pricing", whether Stripe keeps its fee on refunds, and dispute liability for direct charges.

### WP12 Cancel, reschedule, refunds (phase 4, hard)
model: claude-opus-5-5. review: claude-opus-5-5. sec: true. depends: WP11.
- AC-12.1 Cancel and reschedule per section 8.3 and D7, using `policy_snapshot_json`, not the organization's current policy.
- AC-12.2 Bulk cancel for a day: a confirm page lists the bookings and total refund, then cancels and refunds each. A partial failure is reported per booking and retried by queue.
- AC-12.3 Every refund and cancel writes `audit_log`.
- AC-12.4 The `reconcile` job exists and a test with a seeded mismatch raises `needs_attention`.

### WP13 Reminders, contact relay, rate limits (phase 5)
model: claude-sonnet-5-5. review: claude-opus-5-5. sec: false. depends: WP8.
- AC-13.1 `reminder_24h` is sent once per booking, including when the job runs twice.
- AC-13.2 The contact form relays with reply-to set and never reveals the trainer's address to the booker page.
- AC-13.3 SEC5 limits are enforced and tested.

### WP14 White label (phase 5)
model: claude-sonnet-5-5. review: claude-opus-5-5. sec: false. depends: WP2.
- AC-14.1 An owner sets three colors and uploads a logo of at most 10 kB (PNG, WebP or SVG sanitized by allowlist).
- AC-14.2 P2 contrast rule enforced on save. D11 footer present on every public page.

### WP15 Events and admin (phase 5)
model: claude-sonnet-5-5. review: claude-opus-5-5. sec: false. depends: WP7.
- AC-15.1 Events recorded server-side: `page_view_org`, `page_view_session`, `hold_created`, `booking_confirmed`, `booking_paid`, `trainer_signed_up`, `calendar_connected`, `stripe_connected`, `first_booking`.
- AC-15.2 DM3 holds, proven by a test that scans `props_json`.
- AC-15.3 `/admin` is limited to the allowlist and shows weekly counts.

### WP16 Hardening (phase 6)
model: claude-opus-5-5. review: claude-fable-5-2. sec: true. depends: all above.
- AC-16.1 A written security review covering auth, tokens, tenancy, webhooks, payments and input handling. No open high or medium finding.
- AC-16.2 A manual screen reader pass of the booking flow, with findings fixed.
- AC-16.3 A load test at 50 requests per second on a booking page for 5 minutes with p95 server time at most 100 ms.
- AC-16.4 A restore drill: restore staging D1 to a point 1 hour earlier, documented in `docs/runbook.md`.

### WP17 Docs and explainers (phase 6)
model: claude-sonnet-5-5. review: claude-opus-5-5. sec: false. depends: WP16.
- AC-17.1 `docs/ARCHITECTURE.md` (one page), `docs/tour.md` (10 files in reading order), `docs/states.md`, `docs/runbook.md`, `docs/decisions/` with one record per decision in section 4.
- AC-17.2 `docs/explainers/technical-founder.md` answers the 12 questions in the human plan with file references.
- AC-17.3 `docs/explainers/non-technical/`: how it works, vendors and costs, data we hold, money flow, when it breaks, handover sheet. No code, no file names, every cost or risk has a number.
- AC-17.4 claude-haiku-5-5 checks each explainer against this file and reports mismatches.

### WP18 Pilot and launch (phase 6)
model: claude-sonnet-5-5 for fixes. review: claude-opus-5-5. sec: false. depends: WP17. human: Google verification submission, demo video, live $1 booking and refund.
- AC-18.1 Two weeks of 1822's real sessions with zero double bookings and zero unreconciled payments.
- AC-18.2 Google OAuth verification approved for the production project.

## 14. Phase gates

The Director stops at each gate and reports to Colin. Work on the next phase starts only after Colin approves.

| gate | passes when |
| --- | --- |
| G1 | WP1 to WP3 merged. Staging (D22) serves `/`, `/privacy`, `/terms`. AC-1.3 demonstrated |
| G2 | WP4 to WP8 merged. Colin creates an organization and a second person books a free session on a phone with JavaScript off in under 60 seconds |
| G3 | WP9 and WP10 merged. 7 days on Colin's real calendar with every change reflected within 15 minutes. AC-7.4 passes with calendar checks on |
| G4 | WP11 and WP12 merged. AC-11.4 passes. HUMAN: one live $1 booking and refund |
| G5 | WP13 to WP15 merged. A second organization with its own theme passes P2 |
| G6 | WP16 to WP18 complete |

## 15. Out of scope for v1

Email link sign-in, round-robin, packages, recurring bookings, Outlook, Apple Calendar, custom domains, SMS, booker-paid fees, waitlists, coupons, taxes, multi-currency, a phone app, any 1822 business tool, GoHighLevel integration.

## 16. Facts to verify before use

Do not treat these as true until Research confirms them with a link opened that day.
- V1 Stripe keeps its processing fee on refunds.
- V2 Google watch channel maximum lifetime.
- V3 Resend free plan limits and idempotency key support.
- V4 Cloudflare gradual deployment commands, Queues plan requirement, and D1 batch transaction semantics. Researched 2026-11-16, see `docs/decisions/2026-11-16-research-v4-v5.md`. Still open: D1 batch rollback must be proven by a test before WP7 relies on it.
- V5 Brotli quality available in the CI runner matches what Cloudflare serves. Researched 2026-11-16: it does not match. See D13.
