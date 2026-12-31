# Cloudflare primer

LAXCAL runs as one Cloudflare Worker. This page explains the few ideas you need.

## Concepts

**Worker.** A small program that Cloudflare runs close to the visitor, on demand. It receives an HTTP request and returns a response. There are no servers to manage. Ours lives in `src/index.ts`.

**Binding.** A named connection from the Worker to something else, declared in `wrangler.jsonc`. Our database binding is `DB`, so code reads `env.DB`. The Worker never holds a password for it. Each environment (local, staging, production) repeats its own bindings.

**D1.** Cloudflare's SQL database, built on SQLite. We change its shape with plain SQL files in `migrations/`, applied in order.

**Cron Trigger.** A schedule, such as "every hour", that starts the Worker without a visitor. We have none yet.

**Queue.** A line of messages. One part of the system adds a message and the Worker handles it later, so slow work stays off the page request. We have none yet.

## The 8 Wrangler commands this repo uses

Wrangler is Cloudflare's command line tool.

1. `wrangler dev` runs the Worker on your machine, with a local copy of D1, at http://localhost:8787.
2. `wrangler deploy` uploads the Worker and makes it live. CI runs this for staging. Agents never run it for production.
3. `wrangler secret put NAME` stores a secret for the Worker. Secrets never go in the repo.
4. `wrangler tail` streams live logs from a deployed Worker.
5. `wrangler d1 create NAME` makes a new D1 database. Done once per environment.
6. `wrangler d1 migrations create DB NAME` makes the next empty migration file in `migrations/`.
7. `wrangler d1 migrations apply DB` runs migrations that have not run yet. Add `--local` for your machine or `--remote` for a deployed database.
8. `wrangler d1 execute DB --command "SELECT 1"` runs one SQL statement or a file (`--file`), locally with `--local`.

The production deploy workflow also runs `wrangler versions upload`, `wrangler versions deploy` and `wrangler rollback`. A person approves it; agents never run it.
