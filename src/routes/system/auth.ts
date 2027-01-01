// Copyright 1822 LACROSSE LLC
// Google sign-in (AC-4.1) and sign-out (AC-4.2).
//
// GET  /auth/google/start     Sets the 10 minute flow cookie (state, nonce, PKCE verifier) and
//                             redirects to Google. A plain link starts it, so CSP form-action is
//                             not involved (see src/platform/headers.ts).
// GET  /auth/google/callback  PLAN 9.2 guard: state, PKCE, nonce. Not a page render (C7): it only
//                             answers 303, to /app/start, /app or /login?error=.
// POST /auth/logout           P5 CSRF. Deletes the session row, clears the cookie, 303 to /.
//
// SEC10: nothing here logs a code, token, cookie or email. A failure logs a fixed reason code.
import { type Context, Hono } from "hono";
import { newId } from "../../db/ids.ts";
import { createSession, deleteSession } from "../../db/sessions.ts";
import { listMembershipsForUser, upsertUserByGoogleSub } from "../../db/users.ts";
import type { AppDeps, AppEnv } from "../../platform/context.ts";
import {
  clearCookie,
  FLOW_COOKIE,
  FLOW_SECONDS,
  readCookie,
  SESSION_COOKIE,
  SESSION_SECONDS,
  setCookie,
} from "../../platform/cookies.ts";
import { randomToken, safeEqual, sha256Hex } from "../../platform/crypto.ts";
import { database } from "../../platform/database.ts";
import { createGoogleOidc, googleConfig, pkceChallenge } from "../../platform/google-oidc.ts";
import { csrfValid, loadSession, newSessionToken } from "../../platform/session.ts";

type Ctx = Context<AppEnv>;

/** Google's issuer, which it also returns as the `iss` callback parameter (RFC 9207). */
const ISSUER = "https://accounts.google.com";

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const SESSION_TOKEN = TOKEN;

type Flow = { state: string; nonce: string; verifier: string };

/** Flow cookie value: `v1.<issued at>.<state>.<nonce>.<verifier>`, each token 256 random bits. */
function encodeFlow(flow: Flow, issuedAt: number): string {
  return ["v1", String(issuedAt), flow.state, flow.nonce, flow.verifier].join(".");
}

/** The flow, or null when the cookie is missing, malformed or older than 10 minutes. */
export function decodeFlow(value: string | null, now: number): Flow | null {
  if (!value) return null;
  const [v, at, state, nonce, verifier, ...rest] = value.split(".");
  if (v !== "v1" || rest.length > 0 || !at || !/^\d{1,12}$/.test(at)) return null;
  const issuedAt = Number(at);
  if (issuedAt > now + 60 || now - issuedAt > FLOW_SECONDS) return null;
  if (!state || !nonce || !verifier || ![state, nonce, verifier].every((t) => TOKEN.test(t))) {
    return null;
  }
  return { state, nonce, verifier };
}

function redirect(c: Ctx, location: string, cookies: string[]): Response {
  for (const cookie of cookies) c.header("Set-Cookie", cookie, { append: true });
  c.header("Cache-Control", "no-store");
  return c.redirect(location, 303);
}

function notConfigured(c: Ctx): Response {
  // Fail closed: production has no Google client yet, and nothing falls back.
  return c.text("Sign-in is not configured.", 503, { "cache-control": "no-store" });
}

function addDb(c: Ctx, start: number): void {
  c.set("dbMs", (c.get("dbMs") ?? 0) + performance.now() - start);
}

export function authRoutes(deps: AppDeps) {
  const google = createGoogleOidc({
    fetch: deps.fetch,
    now: deps.now,
    endpoints: deps.googleEndpoints,
  });

  return new Hono<AppEnv>()
    .get("/auth/google/start", async (c) => {
      // TODO(WP13, SEC5): rate limit to 10 sign-in starts per IP per hour (AC-13.3).
      const cfg = googleConfig(c.env);
      if (!cfg) return notConfigured(c);
      const flow = { state: randomToken(), nonce: randomToken(), verifier: randomToken() };
      const url = google.authorizationUrl(cfg, {
        state: flow.state,
        nonce: flow.nonce,
        codeChallenge: await pkceChallenge(flow.verifier),
      });
      return redirect(c, url, [setCookie(FLOW_COOKIE, encodeFlow(flow, deps.now()), FLOW_SECONDS)]);
    })

    .get("/auth/google/callback", async (c) => {
      const cfg = googleConfig(c.env);
      if (!cfg) return notConfigured(c);
      const clearFlow = clearCookie(FLOW_COOKIE);
      const fail = (reason: string) => {
        console.warn(`sign-in failed: ${reason}`);
        return redirect(c, "/login?error=failed", [clearFlow]);
      };
      if (c.req.query("error") !== undefined) {
        return redirect(c, "/login?error=cancelled", [clearFlow]);
      }
      const now = deps.now();
      const flow = decodeFlow(readCookie(c.req.header("cookie"), FLOW_COOKIE), now);
      if (!flow) return fail("flow_cookie");
      const state = c.req.query("state");
      if (!state || !(await safeEqual(state, flow.state))) return fail("state");
      const iss = c.req.query("iss");
      if (iss !== undefined && iss !== ISSUER) return fail("iss_param");
      const code = c.req.query("code");
      if (!code || code.length > 2048) return fail("code");

      const result = await google.signIn(cfg, {
        code,
        verifier: flow.verifier,
        nonce: flow.nonce,
      });
      if (!result.ok) return fail(result.reason);

      const db = database(c.env);
      const { identity } = result;
      const dbStart = performance.now();
      let target: string;
      let token: string;
      try {
        // A session cookie the browser still holds is ended first, so signing in again (or as
        // someone else) never leaves the old session usable.
        const old = readCookie(c.req.header("cookie"), SESSION_COOKIE);
        if (old && SESSION_TOKEN.test(old)) await deleteSession(await sha256Hex(old), db);
        const userId = await upsertUserByGoogleSub(
          {
            id: newId(),
            googleSub: identity.sub,
            email: identity.email,
            name: identity.name,
            createdAt: now,
          },
          db,
        );
        const fresh = await newSessionToken();
        token = fresh.token;
        await createSession(
          { tokenHash: fresh.tokenHash, userId, expiresAt: now + SESSION_SECONDS, createdAt: now },
          db,
        );
        const memberships = await listMembershipsForUser(userId, db);
        target = memberships.length > 0 ? "/app" : "/app/start";
      } catch {
        // D1 failed: still clear the flow cookie and answer like any other failed sign-in.
        return fail("db");
      } finally {
        addDb(c, dbStart);
      }
      return redirect(c, target, [setCookie(SESSION_COOKIE, token, SESSION_SECONDS), clearFlow]);
    })

    .post("/auth/logout", async (c) => {
      const clearSession = clearCookie(SESSION_COOKIE);
      const dbStart = performance.now();
      const session = await loadSession(c.env, c.req.header("cookie"), deps.now());
      addDb(c, dbStart);
      if (!session) return redirect(c, "/", [clearSession]);
      const form = await c.req.parseBody();
      if (!(await csrfValid(session, form._csrf))) {
        return c.text("Forbidden", 403, { "cache-control": "no-store" });
      }
      const delStart = performance.now();
      await deleteSession(session.tokenHash, database(c.env));
      addDb(c, delStart);
      return redirect(c, "/", [clearSession]);
    });
}
