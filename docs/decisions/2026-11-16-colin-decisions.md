# Decisions confirmed by Colin, 2026-11-16

Colin approved the Director's recommended answers in one reply ("Yes, proceed").

| id | decision | why |
| --- | --- | --- |
| D3 | Proceed on the default: Stripe's fee comes out of the trainer's payout. Still pending legal | Nothing touches fees before WP11 |
| D4 | Repo is `FiailiAed/laxcal`, private. `PLAN.md` is the first commit on `main` | Repo already existed and was reachable |
| D6 | `session_types.capacity` may exceed 1 | Group sessions are in scope |
| D13 | C1 stays 14,000 bytes at Brotli quality 11. CI also reports quality 4, report only. Real bytes are measured on staging at G1, then Colin decides whether to tighten | Cloudflare's automatic compression is not quality 11 (see research record) |
| D14 | The R3 rollback triggers are scripted in `deploy.yml` | Cloudflare documents no automatic rollback |
| D15 | Tests use `@cloudflare/vitest-plugin` with Vitest 4.1 or later | `@cloudflare/vitest-pool-workers` is deprecated and renamed |
| D16 | WP1 starts before the Cloudflare account exists. Its pull request is not merged until AC-1.4 is shown | Checks 1 to 5 and 9 need no Cloudflare account |
| D17 | LGPL-2.1 and LGPL-3.0 are allowed for dev-only packages. Shipped packages keep the strict allowlist. Colin: "Yes, dev-only" | The LGPL packages (`@img/sharp-*`, via `@cloudflare/vitest-plugin`) run only in tests. Review built the Worker bundle and found none of them in it |
| D18 | Upgrade `FiailiAed` to GitHub Pro | GitHub docs: on Free, environments and environment secrets exist only for public repos |
| D19 | Production approval is an actor check in the workflow plus a `main`-only environment | GitHub docs: required reviewers are only available for public repos on Free, Pro and Team |
| D20 | A second GitHub account for agents | GitHub docs: pull request authors cannot approve their own pull requests |
| D21 | CODEOWNERS extended to `scripts/`, `package.json`, `CODEOWNERS` and the check config files | A pull request could turn a check green by editing the check's own config |

Colin approved D18 to D21 in one reply ("Yes, all four"). Sources:
https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments
https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/reviewing-changes-in-pull-requests/approving-a-pull-request-with-required-reviews

WP0 status on this date: H0.3 done (verified by the Director). H0.1, H0.2 and H0.4 not done.

## 2026-12-30

| ID | Decision | Reason |
| --- | --- | --- |
| D22 | Staging uses its `workers.dev` address until laxcal.co is registered. Colin: "Yes, workers.dev" | laxcal.co is not bought yet, and a custom domain needs the domain on Cloudflare first |
| D23 | Repo made public by Colin. Replaces D18 (no GitHub Pro) | Colin chose not to buy GitHub Pro. Public repos get environments, branch protection and required reviewers free |

## 2026-12-31

| ID | Decision | Reason |
| --- | --- | --- |
| D24 | Judge C1 at Brotli quality 4. Colin: "Judge at Brotli q4" | Staging measurement at G1: Cloudflare's Brotli matches CI q4 to within 1 byte; q11 undercounted real bytes by 22% to 37% |
| D25 | WP4's security review ran on claude-opus-5-5, not claude-fable-5-2. Colin: "Use Opus instead" | Fable was out of usage credits. The Opus session was fresh and separate from the Review agent |
| D26 | Overrides are wall time in the organization's zone; WP6 reads them that way. Colin: "Yes" | `availability_overrides` has no `tz` column, and no migration in WP5 |
| D27 | Any organization member may manage locations for now. Colin: "Yes for now, will want to scope permissions for trainers that are not admins of the organization" | Locations are shared by the organization; role scoping comes later |
| D28 | Cap 50 locations per organization (Colin: "Yes") and 50 running weekly rules per trainer (WP5 review S1) | Keeps /app/sessions and /app/hours bounded under C1 |
| D29 | Closed wins when open and closed overrides overlap. Colin: "use your recommendations" | Never offers time the trainer closed; WP6 review agreed |
| D30 | Repeated fall-back wall times offered once, at the first occurrence. Colin: "use your recommendations" | Follows PLAN 8.1 step 3; affects at most 4 starts a year |
| D31 | Hours forms accept 24:00 as an end time. Colin: "use your recommendations" | Without it a window cannot reach midnight and the last quarter-hour start is lost |
| D32 | Add `hold_rate_log` and `booking_effects` (WP7, migration 0002) and the HMAC form token | SEC5 needs a per-network count with no raw IP stored; S2/S3 need a durable effect ledger so confirmed bookings never lose emails or calendar writes. WP7 review S7 |
| D33 | Free booker cancel ends `cancelled`, no refund effect; rate limit counts successful holds over a rolling hour | WP7 review agreed with both readings of PLAN 8.3 and SEC5 |
| D34 | Local Playwright output is the evidence for AC-7.6 until CI runs seeded e2e specs locally | The specs seed local D1; the preview run cannot. WP7 review S5 |
| D35 | WP7's security review ran on claude-opus-5-5, not claude-fable-5-2. Colin: "Use Opus". Limits: 4 upcoming bookings per email per organization, 30 holds per hour per IPv6 /48 | Fable was out of usage credits. The review found free bookings could fill every slot from many IPv6 networks; fixed before merge |
