# LAXCAL

One Cloudflare Worker: TypeScript, Hono, D1, Wrangler.

## Local setup

Needs Node 22.12 or later; `.nvmrc` pins 22.17.0 (nvm users run `nvm use` first).

```sh
git clone https://github.com/FiailiAed/laxcal && cd laxcal
npm ci
npm test
npx wrangler dev
```

Before `npx wrangler dev`, copy `.dev.vars.example` to `.dev.vars` (git-ignored): it holds the
local-only booking keys. Then open http://localhost:8787/healthz. New to Cloudflare? Read `docs/cloudflare-primer.md`.

To sign in locally, add one line to `.dev.vars` (git-ignored), `GOOGLE_CLIENT_SECRET=` and the
development client's secret, then open http://localhost:8787/login in Chrome or Firefox. Only
Google test users can sign in. Without the file, sign-in answers "Sign-in is not configured."

To see one free booking go through the code step by step, with the file and line of each step,
run `node --experimental-strip-types scripts/trace-booking.ts`. It uses the local database only.

## The ten pull request checks

All are required. They run in this order (`.github/workflows/ci.yml`).

1. `tsc --noEmit` and `biome check` (plus the copyright-line check)
2. gitleaks
3. Vitest unit and property tests, `src/domain/` coverage at least 95% lines and branches
4. `scripts/check-migrations.ts`: migrations apply to an empty D1 and to the staging schema, and none drops a column `src/` reads
5. `scripts/budget.ts`: every route, Brotli q4, fail above 14,000 bytes (q11 is report only), size table posted on the pull request
6. Playwright against the preview deploy, each spec with JavaScript on and off
7. axe on every page, fail on serious or critical
8. Lighthouse CI on the preview, fail if LCP is above 1,000 ms or CLS is above 0
9. `npm audit --audit-level=high` and the license allowlist check
10. Review agent verdict on the pull request, then the owner's approval (a process step, not a job). Agent pull requests come from a second GitHub account so the owner can approve them (D20). Until that account exists, the Review agent's verdict is a PR comment and the owner merges by hand.

Pull requests from forks run checks 1 to 5 only.

Previews run on a separate `laxcal-preview` Worker and database with a dummy Google secret, so preview sign-in never completes and pull request code never touches staging's data or secrets.

## NOT RUN means red

Checks 4, 6, 7 and 8 and the preview deploy need Cloudflare secrets. If the secrets are missing, the job prints `NOT RUN: needs Cloudflare secrets` and fails. A check that did not run never counts as passed.

## Deploys

Merge to `main` applies migrations to staging, deploys staging and runs the smoke spec (`.github/workflows/deploy.yml`). Production is a manual workflow (`workflow_dispatch`) that only FiailiAed may start, and only from `main`: its first step fails for any other `github.triggering_actor` or ref, and the `production` environment deploys from `main` only (D19).
