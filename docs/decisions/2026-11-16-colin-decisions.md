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

WP0 status on this date: H0.3 done (verified by the Director). H0.1, H0.2 and H0.4 not done.
