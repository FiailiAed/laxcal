// Copyright 1822 LACROSSE LLC
// WP4: Google sign-in (AC-4.1), sessions and sign-out (AC-4.2), /app/start (AC-4.3, AC-4.4) and
// the /app guard (AC-4.5). Google is a fake (tests/fixtures/google.ts): no test calls Google.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createOrganizationWithOwner } from "../../../src/db/organizations.ts";
import { RESERVED_SLUGS } from "../../../src/domain/org-setup.ts";
import { createApp } from "../../../src/index.ts";
import { sha256Hex } from "../../../src/platform/crypto.ts";
import { database } from "../../../src/platform/database.ts";
import { FIXTURE_NOW } from "../../fixtures/db/core.ts";
import { rawSql } from "../../fixtures/db/raw.ts";
import {
  CLIENT_ID,
  CLIENT_SECRET,
  FAKE_ENDPOINTS,
  fakeGoogle,
  REDIRECT_URI,
  type Tamper,
} from "../../fixtures/google.ts";

const ATTRS = "Path=/; HttpOnly; Secure; SameSite=Lax";
const configured = Object.assign({}, env, {
  GOOGLE_CLIENT_ID: CLIENT_ID,
  GOOGLE_REDIRECT_URI: REDIRECT_URI,
  GOOGLE_CLIENT_SECRET: CLIENT_SECRET,
});

let subs = 0;

/** One fresh app with a fake Google and a clock the test controls. */
async function setup(bindings: object = configured) {
  const clock = { now: FIXTURE_NOW };
  const google = await fakeGoogle(() => clock.now);
  const app = createApp({
    fetch: google.fetch,
    now: () => clock.now,
    googleEndpoints: FAKE_ENDPOINTS,
  });
  const request = (path: string, init: RequestInit = {}) =>
    app.request(`http://localhost:8787${path}`, init, bindings);

  /** GET /auth/google/start: the Google URL and the flow cookie. */
  async function start() {
    const res = await request("/auth/google/start");
    expect(res.status).toBe(303);
    const location = res.headers.get("location") ?? "";
    const setCookie = res.headers.getSetCookie();
    const flow = setCookie[0]?.split(";")[0] ?? "";
    return { res, location, flow, state: new URL(location).searchParams.get("state") ?? "" };
  }

  /** The whole sign-in: start, Google's consent (optionally tampered), callback. */
  async function signIn(tamper: Tamper = {}, sub = `google-sub-${subs++}`) {
    const s = await start();
    const code = google.authorize(s.location, { ...tamper, claims: { sub, ...tamper.claims } });
    const callbackPath = `/auth/google/callback?state=${s.state}&code=${code}`;
    const res = await request(callbackPath, { headers: { cookie: s.flow } });
    const session = res.headers.getSetCookie().find((c) => c.startsWith("__Host-laxcal_session="));
    const token = session?.split(";")[0]?.split("=")[1] ?? "";
    return {
      res,
      token,
      cookie: `__Host-laxcal_session=${token}`,
      flow: s.flow,
      callbackPath,
      sub,
    };
  }

  return { app, clock, google, request, start, signIn };
}

async function sessionCount(): Promise<number> {
  return (
    (await rawSql.prepare("SELECT COUNT(*) AS n FROM auth_sessions").first<{ n: number }>())?.n ?? 0
  );
}

function expectFailed(res: Response, error = "failed") {
  expect(res.status).toBe(303);
  expect(res.headers.get("location")).toBe(`/login?error=${error}`);
  expect(res.headers.getSetCookie()).toEqual([`__Host-laxcal_oauth=; Max-Age=0; ${ATTRS}`]);
  expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
}

let logs: string[] = [];
beforeEach(() => {
  logs = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("AC-4.1: authorization code flow with PKCE, state and nonce", () => {
  it("start redirects to Google with exactly the sign-in parameters and sets the flow cookie", async () => {
    const t = await setup();
    const { res, location, flow } = await t.start();
    const url = new URL(location);
    expect(`${url.origin}${url.pathname}`).toBe(FAKE_ENDPOINTS.authorization);
    const q = url.searchParams;
    expect([...q.keys()].sort()).toEqual(
      [
        "client_id",
        "code_challenge",
        "code_challenge_method",
        "nonce",
        "redirect_uri",
        "response_type",
        "scope",
        "state",
      ].sort(),
    );
    expect(q.get("client_id")).toBe(CLIENT_ID);
    expect(q.get("redirect_uri")).toBe(REDIRECT_URI);
    expect(q.get("response_type")).toBe("code");
    expect(q.get("scope")).toBe("openid email profile");
    expect(q.get("code_challenge_method")).toBe("S256");
    for (const k of ["state", "nonce", "code_challenge"]) {
      expect(q.get(k)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
    // The verifier is in the cookie only; Google sees its S256 challenge.
    const [, , state, nonce, verifier] = flow.split("=")[1]?.split(".") ?? [];
    expect(q.get("state")).toBe(state);
    expect(q.get("nonce")).toBe(nonce);
    expect(location).not.toContain(verifier);
    expect(res.headers.getSetCookie()).toEqual([`${flow}; Max-Age=600; ${ATTRS}`]);
    expect(flow).toMatch(
      new RegExp(`^__Host-laxcal_oauth=v1\\.${FIXTURE_NOW}(\\.[A-Za-z0-9_-]{43}){3}$`),
    );
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(t.google.calls).toEqual({ token: 0, jwks: 0 }); // starting calls nothing
  });

  it("each start uses fresh state, nonce and verifier", async () => {
    const t = await setup();
    const a = await t.start();
    const b = await t.start();
    expect(a.flow).not.toBe(b.flow);
    expect(a.state).not.toBe(b.state);
  });

  it("a new user signs in: user row, session cookie, 303 to /app/start", async () => {
    const t = await setup();
    const before = await sessionCount();
    const { res, token, sub } = await t.signIn();
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/app/start");
    expect(res.headers.getSetCookie()).toEqual([
      `__Host-laxcal_session=${token}; Max-Age=2592000; ${ATTRS}`,
      `__Host-laxcal_oauth=; Max-Age=0; ${ATTRS}`,
    ]);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await sessionCount()).toBe(before + 1);
    const user = await rawSql
      .prepare("SELECT email, name FROM users WHERE google_sub = ?")
      .bind(sub)
      .first();
    expect(user).toEqual({ email: "trainer@example.com", name: "Test Trainer" });
    // The token exchange sent the PKCE verifier, the client secret and the registered URI.
    const body = t.google.tokenRequests.at(-1);
    expect(body?.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body?.get("redirect_uri")).toBe(REDIRECT_URI);
    expect(body?.get("grant_type")).toBe("authorization_code");
  });

  it("the same Google account signs in again as the same user, with fresh email and name", async () => {
    const t = await setup();
    const sub = `google-sub-${subs++}`;
    await t.signIn({}, sub);
    await t.signIn({ claims: { email: "new@example.com", name: "Renamed" } }, sub);
    const rows = await rawSql
      .prepare("SELECT email, name FROM users WHERE google_sub = ?")
      .bind(sub)
      .all();
    expect(rows.results).toEqual([{ email: "new@example.com", name: "Renamed" }]);
  });

  it('accepts the issuer "accounts.google.com" without the scheme (Google documents both)', async () => {
    const t = await setup();
    const { res } = await t.signIn({ claims: { iss: "accounts.google.com" } });
    expect(res.headers.get("location")).toBe("/app/start");
  });

  it("a wrong state is refused before any call to Google", async () => {
    const t = await setup();
    const s = await t.start();
    const other = await t.start();
    const code = t.google.authorize(s.location);
    const before = await sessionCount();
    const res = await t.request(`/auth/google/callback?state=${other.state}&code=${code}`, {
      headers: { cookie: s.flow },
    });
    expectFailed(res);
    expect(t.google.calls.token).toBe(0);
    expect(await sessionCount()).toBe(before);
  });

  it("a missing state is refused", async () => {
    const t = await setup();
    const s = await t.start();
    const code = t.google.authorize(s.location);
    const res = await t.request(`/auth/google/callback?code=${code}`, {
      headers: { cookie: s.flow },
    });
    expectFailed(res);
  });

  it("a missing flow cookie is refused", async () => {
    const t = await setup();
    const s = await t.start();
    const code = t.google.authorize(s.location);
    expectFailed(await t.request(`/auth/google/callback?state=${s.state}&code=${code}`));
    expect(t.google.calls.token).toBe(0);
  });

  it("an expired flow cookie (over 10 minutes) is refused", async () => {
    const t = await setup();
    const s = await t.start();
    const code = t.google.authorize(s.location);
    t.clock.now += 601;
    const res = await t.request(`/auth/google/callback?state=${s.state}&code=${code}`, {
      headers: { cookie: s.flow },
    });
    expectFailed(res);
    expect(t.google.calls.token).toBe(0);
  });

  it("a malformed flow cookie is refused", async () => {
    const t = await setup();
    const s = await t.start();
    const code = t.google.authorize(s.location);
    const bad = `${s.flow}.extra`;
    expectFailed(
      await t.request(`/auth/google/callback?state=${s.state}&code=${code}`, {
        headers: { cookie: bad },
      }),
    );
  });

  it("PKCE: a verifier that does not match the challenge is refused by the token endpoint", async () => {
    const t = await setup();
    const s = await t.start();
    const code = t.google.authorize(s.location);
    const parts = s.flow.split(".");
    parts[4] = "A".repeat(43);
    const res = await t.request(`/auth/google/callback?state=${s.state}&code=${code}`, {
      headers: { cookie: parts.join(".") },
    });
    expectFailed(res);
    expect(t.google.calls.token).toBe(1);
  });

  it("a replayed code and state (same callback, same cookie) gets no second session", async () => {
    const t = await setup();
    const first = await t.signIn();
    expect(first.res.headers.get("location")).toBe("/app/start");
    const before = await sessionCount();
    const replay = await t.request(first.callbackPath, { headers: { cookie: first.flow } });
    expectFailed(replay);
    expect(await sessionCount()).toBe(before);
  });

  it("an iss callback parameter other than Google's is refused (RFC 9207)", async () => {
    const t = await setup();
    const s = await t.start();
    const code = t.google.authorize(s.location);
    const res = await t.request(
      `/auth/google/callback?state=${s.state}&code=${code}&iss=https%3A%2F%2Fevil.test`,
      { headers: { cookie: s.flow } },
    );
    expectFailed(res);
  });

  it("the user cancelling at Google goes back to /login with a notice", async () => {
    const t = await setup();
    const s = await t.start();
    const res = await t.request(`/auth/google/callback?error=access_denied&state=${s.state}`, {
      headers: { cookie: s.flow },
    });
    expectFailed(res, "cancelled");
  });

  const refused: [string, Tamper][] = [
    ["wrong nonce", { claims: { nonce: "A".repeat(43) } }],
    ["missing nonce", { claims: { nonce: undefined } }],
    ["wrong aud", { claims: { aud: "someone-else.apps.googleusercontent.com" } }],
    ["aud with a second audience", { claims: { aud: [CLIENT_ID, "other"] } }],
    ["wrong iss", { claims: { iss: "https://accounts.google.test" } }],
    ["expired token", { claims: { exp: FIXTURE_NOW - 61 } }],
    ["issued in the future", { claims: { iat: FIXTURE_NOW + 3600, exp: FIXTURE_NOW + 7200 } }],
    ["bad signature", { wrongKey: true }],
    ["unknown kid", { header: { kid: "k-unknown" } }],
    ["alg none", { header: { alg: "none" } }],
    ["alg HS256", { header: { alg: "HS256" } }],
    ["email_verified false", { claims: { email_verified: false } }],
    ["email_verified missing", { claims: { email_verified: undefined } }],
    ["empty sub", { claims: { sub: "" } }],
  ];

  it.each(refused)("%s is refused, with no session and no user", async (_name, tamper) => {
    const t = await setup();
    const before = await sessionCount();
    const sub = `refused-${subs++}`;
    const { res } = await t.signIn(tamper, tamper.claims?.sub === "" ? "" : sub);
    expectFailed(res);
    expect(await sessionCount()).toBe(before);
    const user = await rawSql
      .prepare("SELECT id FROM users WHERE google_sub = ?")
      .bind(sub)
      .first();
    expect(user).toBeNull();
  });

  it("a token within the 60 second clock skew is accepted", async () => {
    const t = await setup();
    const { res } = await t.signIn({ claims: { exp: FIXTURE_NOW - 59 } });
    expect(res.headers.get("location")).toBe("/app/start");
  });

  it("JWKS keys are cached across sign-ins and refetched for an unknown kid", async () => {
    const t = await setup();
    await t.signIn();
    await t.signIn();
    expect(t.google.calls.jwks).toBe(1);
    t.clock.now += 120; // past the refetch throttle
    expectFailed((await t.signIn({ header: { kid: "k-rotated" } })).res);
    expect(t.google.calls.jwks).toBe(2);
    // An unknown kid right after a refetch does not fetch again.
    expectFailed((await t.signIn({ header: { kid: "k-rotated" } })).res);
    expect(t.google.calls.jwks).toBe(2);
  });

  it("JWKS keys are refetched once their max-age has passed", async () => {
    const t = await setup();
    await t.signIn();
    t.clock.now += 3601;
    await t.signIn();
    expect(t.google.calls.jwks).toBe(2);
  });

  it("without GOOGLE_CLIENT_SECRET sign-in fails closed with 503 and calls nothing", async () => {
    const { GOOGLE_CLIENT_SECRET: _omit, ...noSecret } = configured;
    const t = await setup(noSecret);
    for (const path of ["/auth/google/start", "/auth/google/callback?state=x&code=y"]) {
      const res = await t.request(path);
      expect(res.status).toBe(503);
      expect(await res.text()).toBe("Sign-in is not configured.");
      expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    }
    expect(t.google.calls).toEqual({ token: 0, jwks: 0 });
  });

  it("a D1 failure in the callback is a failed sign-in that still clears the flow cookie", async () => {
    const broken = Object.assign({}, configured, {
      DB: {
        prepare() {
          throw new Error("D1 unavailable");
        },
        batch() {
          throw new Error("D1 unavailable");
        },
      },
    });
    const t = await setup(broken);
    const { res } = await t.signIn();
    expectFailed(res);
    expect(logs).toContain("sign-in failed: db");
  });

  it("signing in again ends the session the browser presented", async () => {
    const t = await setup();
    const first = await t.signIn();
    const oldHash = await sha256Hex(first.token);
    const s = await t.start();
    const code = t.google.authorize(s.location, { claims: { sub: first.sub } });
    const res = await t.request(`/auth/google/callback?state=${s.state}&code=${code}`, {
      headers: { cookie: `${s.flow}; ${first.cookie}` },
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/app/start");
    const old = await rawSql
      .prepare("SELECT token_hash FROM auth_sessions WHERE token_hash = ?")
      .bind(oldHash)
      .first();
    expect(old).toBeNull();
    expect((await t.request("/app/start", { headers: { cookie: first.cookie } })).status).toBe(303);
  });

  it("SEC10: no code, token, cookie or email reaches the logs", async () => {
    const t = await setup();
    const ok = await t.signIn();
    await t.signIn({ claims: { nonce: "B".repeat(43) } });
    await t.signIn({ wrongKey: true });
    const all = logs.join("\n");
    expect(logs.length).toBeGreaterThan(0); // failures are logged, by reason code
    for (const line of logs) expect(line).toMatch(/^sign-in failed: [a-z_]+$/);
    expect(all).not.toContain(ok.token);
    expect(all).not.toContain("@example.com");
    expect(all).not.toContain("code-");
    expect(all).not.toContain(CLIENT_SECRET);
  });
});

describe("AC-4.2: SEC2 sessions and sign-out", () => {
  it("D1 holds only the SHA-256 of the session token", async () => {
    const t = await setup();
    const { token } = await t.signIn();
    const hash = await sha256Hex(token);
    const row = await rawSql
      .prepare("SELECT token_hash, expires_at, created_at FROM auth_sessions WHERE token_hash = ?")
      .bind(hash)
      .first();
    expect(row).toEqual({
      token_hash: hash,
      expires_at: FIXTURE_NOW + 30 * 86_400,
      created_at: FIXTURE_NOW,
    });
    const leaked = await rawSql
      .prepare("SELECT COUNT(*) AS n FROM auth_sessions WHERE token_hash = ?")
      .bind(token)
      .first<{ n: number }>();
    expect(leaked?.n).toBe(0);
  });

  it("sign-out with the CSRF token deletes the session row and clears the cookie", async () => {
    const t = await setup();
    const { cookie, token } = await t.signIn();
    const page = await (await t.request("/app/start", { headers: { cookie } })).text();
    const csrf = /name="_csrf" value="([^"]+)"/.exec(page)?.[1] ?? "";
    expect(csrf).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(csrf).not.toBe(token);

    const res = await t.request("/auth/logout", {
      method: "POST",
      headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ _csrf: csrf }),
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
    expect(res.headers.getSetCookie()).toEqual([`__Host-laxcal_session=; Max-Age=0; ${ATTRS}`]);
    const row = await rawSql
      .prepare("SELECT token_hash FROM auth_sessions WHERE token_hash = ?")
      .bind(await sha256Hex(token))
      .first();
    expect(row).toBeNull();
    // The old cookie no longer works.
    const after = await t.request("/app", { headers: { cookie } });
    expect(after.status).toBe(303);
    expect(after.headers.get("location")).toBe("/login");
  });

  it.each([
    ["missing", undefined],
    ["wrong", "A".repeat(43)],
    ["another session's", "other"],
  ])("sign-out with a %s CSRF token is 403 and keeps the session", async (_n, value) => {
    const t = await setup();
    const { cookie, token } = await t.signIn();
    let csrf = value;
    if (value === "other") {
      const other = await t.signIn();
      const page = await (
        await t.request("/app/start", { headers: { cookie: other.cookie } })
      ).text();
      csrf = /name="_csrf" value="([^"]+)"/.exec(page)?.[1];
    }
    const res = await t.request("/auth/logout", {
      method: "POST",
      headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(csrf ? { _csrf: csrf } : {}),
    });
    expect(res.status).toBe(403);
    const row = await rawSql
      .prepare("SELECT token_hash FROM auth_sessions WHERE token_hash = ?")
      .bind(await sha256Hex(token))
      .first();
    expect(row).not.toBeNull();
  });

  it("sign-out without a session just clears the cookie", async () => {
    const t = await setup();
    const res = await t.request("/auth/logout", { method: "POST" });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/");
  });

  it("a session past 30 days no longer signs in", async () => {
    const t = await setup();
    const { cookie } = await t.signIn();
    expect((await t.request("/app/start", { headers: { cookie } })).status).toBe(200);
    t.clock.now += 30 * 86_400;
    const res = await t.request("/app/start", { headers: { cookie } });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/login");
  });
});

describe("AC-4.5: every /app route needs a session", () => {
  const paths: [string, string][] = [
    ["GET", "/app"],
    ["GET", "/app/"],
    ["GET", "/app/start"],
    ["POST", "/app/start"],
    ["GET", "/app/bookings"],
    ["GET", "/app/sessions"],
    ["GET", "/app/hours"],
    ["GET", "/app/settings"],
    ["GET", "/app/no/such/page"],
    ["POST", "/app/day/2030-01-07/cancel"],
    ["GET", "/%61pp"], // percent-encoded "/app"
  ];
  const cookies: [string, string | undefined][] = [
    ["no cookie", undefined],
    ["an unknown token", `__Host-laxcal_session=${"A".repeat(43)}`],
    ["a malformed token", "__Host-laxcal_session=x"],
    ["a cookie with the wrong name", "laxcal_session=abc"],
  ];
  for (const [label, cookie] of cookies) {
    it.each(paths)(`%s %s with ${label} is 303 to /login`, async (method, path) => {
      const t = await setup();
      const res = await t.request(path, { method, headers: cookie ? { cookie } : {} });
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe("/login");
      expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    });
  }

  it("a signed-in trainer gets 404 for an unknown /app path", async () => {
    const t = await setup();
    const { cookie } = await t.signIn();
    expect((await t.request("/app/no/such/page", { headers: { cookie } })).status).toBe(404);
  });

  it("C7: page renders never call Google", async () => {
    const t = await setup();
    const { cookie } = await t.signIn();
    const before = { ...t.google.calls };
    for (const path of ["/login", "/app/start", "/app", "/"]) {
      await t.request(path, { headers: { cookie } });
    }
    expect(t.google.calls).toEqual(before);
  });

  it("public pages need no session and set no cookie", async () => {
    const t = await setup();
    for (const path of ["/", "/login", "/privacy", "/apples", "/application"]) {
      const res = await t.request(path);
      expect(res.status, path).not.toBe(303);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
  });
});

describe("AC-4.3 and AC-4.4: /app/start creates the organization", () => {
  async function signedIn() {
    const t = await setup();
    const s = await t.signIn();
    const page = await (await t.request("/app/start", { headers: { cookie: s.cookie } })).text();
    const csrf = /name="_csrf" value="([^"]+)"/.exec(page)?.[1] ?? "";
    const post = (fields: Record<string, string>, withCsrf = true) =>
      t.request("/app/start", {
        method: "POST",
        headers: { cookie: s.cookie, "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(withCsrf ? { _csrf: csrf, ...fields } : fields),
      });
    const userId = (
      await rawSql
        .prepare("SELECT id FROM users WHERE google_sub = ?")
        .bind(s.sub)
        .first<{ id: string }>()
    )?.id;
    return { t, s, page, post, userId };
  }

  let slugs = 0;
  const slug = () => `club-${slugs++}`;

  it("the form has the fields and the consent placeholder label, unticked", async () => {
    const { page } = await signedIn();
    expect(page).toContain('<label for="consent">[[LEGAL: marketing consent]]</label>');
    expect(page).toMatch(
      /<input type="checkbox" id="consent" name="marketing_consent" value="1"\/>/,
    );
    for (const name of ["name", "slug", "tz", "_csrf"]) expect(page).toContain(`name="${name}"`);
    expect(page).toContain('action="/app/start"');
    expect(page).toContain('action="/auth/logout"');
  });

  it("creates the organization and an owner membership, without consent when unticked", async () => {
    const { post, userId, t, s } = await signedIn();
    const sl = slug();
    const res = await post({
      name: "  Test   Club ",
      slug: sl.toUpperCase(),
      tz: "america/chicago",
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/app");
    const org = await rawSql
      .prepare(
        "SELECT id, name, tz, marketing_consent_at, created_at FROM organizations WHERE slug = ?",
      )
      .bind(sl)
      .first<{ id: string; name: string; tz: string; marketing_consent_at: number | null }>();
    expect(org).toMatchObject({
      name: "Test Club",
      tz: "America/Chicago",
      marketing_consent_at: null,
      created_at: FIXTURE_NOW,
    });
    const m = await rawSql
      .prepare("SELECT user_id, role FROM memberships WHERE org_id = ?")
      .bind(org?.id ?? "")
      .all();
    expect(m.results).toEqual([{ user_id: userId, role: "owner" }]);
    // Now set up: /app/start goes to /app, and /app shows the organization.
    const again = await t.request("/app/start", { headers: { cookie: s.cookie } });
    expect(again.status).toBe(303);
    expect(again.headers.get("location")).toBe("/app");
    const home = await t.request("/app", { headers: { cookie: s.cookie } });
    expect(home.status).toBe(200);
    expect(home.headers.get("cache-control")).toBe("no-store");
    expect(await home.text()).toContain("<h1>Test Club</h1>");
    // Signing in again now lands on /app.
    const back = await t.signIn({}, s.sub);
    expect(back.res.headers.get("location")).toBe("/app");
  });

  it("records marketing consent only when the box is ticked", async () => {
    const { post } = await signedIn();
    const sl = slug();
    expect(
      (await post({ name: "Consent Club", slug: sl, tz: "UTC", marketing_consent: "1" })).status,
    ).toBe(303);
    const org = await rawSql
      .prepare("SELECT marketing_consent_at FROM organizations WHERE slug = ?")
      .bind(sl)
      .first();
    expect(org).toEqual({ marketing_consent_at: FIXTURE_NOW });
  });

  it("a second submit does not create a second organization", async () => {
    const { post, userId } = await signedIn();
    await post({ name: "One", slug: slug(), tz: "UTC" });
    const res = await post({ name: "Two", slug: slug(), tz: "UTC" });
    expect(res.headers.get("location")).toBe("/app");
    const n = await rawSql
      .prepare("SELECT COUNT(*) AS n FROM memberships WHERE user_id = ?")
      .bind(userId ?? "")
      .first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  it("P5: a POST without the CSRF token is 403 and creates nothing", async () => {
    const { post } = await signedIn();
    const sl = slug();
    const res = await post({ name: "X", slug: sl, tz: "UTC" }, false);
    expect(res.status).toBe(403);
    expect(
      await rawSql.prepare("SELECT id FROM organizations WHERE slug = ?").bind(sl).first(),
    ).toBeNull();
  });

  it.each(RESERVED_SLUGS)("AC-4.4: the reserved slug %s is rejected", async (reserved) => {
    const { post } = await signedIn();
    const res = await post({ name: "Club", slug: reserved, tz: "UTC" });
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain("That link name is reserved. Choose another.");
    expect(body).toContain('aria-invalid="true"');
  });

  it("invalid fields are re-shown with their errors and values, nothing is created", async () => {
    const { post } = await signedIn();
    const res = await post({ name: "", slug: "a--b", tz: "Mars/Olympus", marketing_consent: "1" });
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain("Enter the organization name.");
    expect(body).toContain("single hyphens");
    expect(body).toContain("Enter a time zone such as America/New_York.");
    expect(body).toContain('value="a--b"');
    expect(body).toMatch(/name="marketing_consent" value="1" checked=""/);
    expect(
      await rawSql.prepare("SELECT id FROM organizations WHERE slug = 'a--b'").first(),
    ).toBeNull();
  });

  it("output is escaped (SEC6)", async () => {
    const { post } = await signedIn();
    const res = await post({ name: '<script>alert(1)</script>"', slug: "x", tz: "UTC" });
    const body = await res.text();
    expect(body).not.toContain("<script>alert(1)");
    expect(body).toContain("&lt;script&gt;");
  });

  it("a taken slug is 400 'taken', decided by the insert itself (the race path)", async () => {
    // The route does no separate existence check: a slug taken by any earlier or concurrent
    // request is caught when the batch hits the UNIQUE constraint, so this is the race path.
    const first = await signedIn();
    const sl = slug();
    await first.post({ name: "First", slug: sl, tz: "UTC" });
    const second = await signedIn();
    const res = await second.post({ name: "Second", slug: sl, tz: "UTC" });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("That link name is taken. Choose another.");
    const rows = await rawSql
      .prepare(
        "SELECT o.name, (SELECT COUNT(*) FROM memberships m WHERE m.user_id = ?) AS n FROM organizations o WHERE o.slug = ?",
      )
      .bind(second.userId ?? "", sl)
      .all();
    expect(rows.results).toEqual([{ name: "First", n: 0 }]);
  });

  it("createOrganizationWithOwner returns slug-taken for a taken slug and writes nothing", async () => {
    const a = await signedIn();
    const b = await signedIn();
    const sl = slug();
    const db = database(configured);
    const org = (id: string) => ({
      id,
      slug: sl,
      name: id,
      tz: "UTC",
      marketingConsentAt: null,
      createdAt: FIXTURE_NOW,
    });
    expect(await createOrganizationWithOwner(org("race-a"), a.userId ?? "", db)).toBe("created");
    expect(await createOrganizationWithOwner(org("race-b"), b.userId ?? "", db)).toBe("slug-taken");
    expect(
      await rawSql.prepare("SELECT id FROM organizations WHERE id = 'race-b'").first(),
    ).toBeNull();
    const m = await rawSql
      .prepare("SELECT COUNT(*) AS n FROM memberships WHERE org_id = 'race-b'")
      .first<{ n: number }>();
    expect(m?.n).toBe(0);
  });

  it("WP4 review: concurrent creates with different slugs give one user exactly one organization", async () => {
    const { userId } = await signedIn();
    const db = database(configured);
    const org = (id: string) => ({
      id,
      slug: slug(),
      name: id,
      tz: "UTC",
      marketingConsentAt: null,
      createdAt: FIXTURE_NOW,
    });
    const results = await Promise.all([
      createOrganizationWithOwner(org("dup-a"), userId ?? "", db),
      createOrganizationWithOwner(org("dup-b"), userId ?? "", db),
    ]);
    expect([...results].sort()).toEqual(["created", "has-organization"]);
    const rows = await rawSql
      .prepare(
        "SELECT o.id FROM organizations o JOIN memberships m ON m.org_id = o.id WHERE m.user_id = ?",
      )
      .bind(userId ?? "")
      .all();
    expect(rows.results).toHaveLength(1);
    const orphans = await rawSql
      .prepare("SELECT COUNT(*) AS n FROM organizations WHERE id IN ('dup-a', 'dup-b')")
      .first<{ n: number }>();
    expect(orphans?.n).toBe(1);
  });

  it("WP4 review: two concurrent /app/start posts with different slugs create one organization", async () => {
    const { post, userId } = await signedIn();
    const [a, b] = await Promise.all([
      post({ name: "Alpha", slug: slug(), tz: "UTC" }),
      post({ name: "Beta", slug: slug(), tz: "UTC" }),
    ]);
    expect([a?.status, b?.status]).toEqual([303, 303]);
    expect([a?.headers.get("location"), b?.headers.get("location")]).toEqual(["/app", "/app"]);
    const n = await rawSql
      .prepare(
        "SELECT COUNT(*) AS n FROM organizations WHERE id IN (SELECT org_id FROM memberships WHERE user_id = ?)",
      )
      .bind(userId ?? "")
      .first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  it("createOrganizationWithOwner writes nothing when the user already has an organization", async () => {
    const { userId } = await signedIn();
    const db = database(configured);
    const first = {
      id: "own-1",
      slug: slug(),
      name: "One",
      tz: "UTC",
      marketingConsentAt: null,
      createdAt: 1,
    };
    const second = { ...first, id: "own-2", slug: slug(), name: "Two" };
    expect(await createOrganizationWithOwner(first, userId ?? "", db)).toBe("created");
    expect(await createOrganizationWithOwner(second, userId ?? "", db)).toBe("has-organization");
    expect(
      await rawSql.prepare("SELECT id FROM organizations WHERE id = 'own-2'").first(),
    ).toBeNull();
  });

  it("createOrganizationWithOwner rethrows a failure that is not a taken slug, and rolls back", async () => {
    const sl = slug();
    const db = database(configured);
    // The owner does not exist, so the membership insert fails its foreign key.
    await expect(
      createOrganizationWithOwner(
        { id: "fk-org", slug: sl, name: "FK", tz: "UTC", marketingConsentAt: null, createdAt: 1 },
        "no-such-user",
        db,
      ),
    ).rejects.toThrow();
    expect(
      await rawSql.prepare("SELECT id FROM organizations WHERE slug = ?").bind(sl).first(),
    ).toBeNull();
  });

  it("a 50 kB name gives a small 400 page: echoed values are clipped (C1)", async () => {
    const { post } = await signedIn();
    const res = await post({
      name: "N".repeat(50_000),
      slug: "s".repeat(50_000),
      tz: "T".repeat(50_000),
    });
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain("Use at most 80 characters.");
    expect(body).toContain(`value="${"N".repeat(160)}"`);
    expect(body).not.toContain("N".repeat(161));
    // Raw bytes under 13,000 bound Brotli q4 under the 14,000 limit; the node test measures q4.
    expect(new TextEncoder().encode(body).length).toBeLessThan(13_000);
  });
});
