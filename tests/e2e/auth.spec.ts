// Copyright 1822 LACROSSE LLC
// WP4 against a running Worker (the PR preview in CI). No real Google sign-in: Google only accepts
// the two registered redirect URIs, so a preview URL cannot finish sign-in. This checks the page,
// the redirect to Google and the /app guard.
import { expect, test } from "@playwright/test";

const CLIENT_ID = "267055138641-ifqvusormiu2qg4rgi48s4u9ks6h34e3.apps.googleusercontent.com";
const REGISTERED_REDIRECTS = [
  "https://laxcal-staging.1822-lacrosse.workers.dev/auth/google/callback",
  "http://localhost:8787/auth/google/callback",
];

test("/login renders a Google sign-in link", async ({ page }) => {
  const res = await page.goto("/login");
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sign in");
  const link = page.getByRole("link", { name: "Sign in with Google" });
  await expect(link).toHaveAttribute("href", "/auth/google/start");
});

test("starting sign-in redirects to Google with code flow, PKCE, state and nonce", async ({
  request,
}) => {
  const res = await request.get("/auth/google/start", { maxRedirects: 0 });
  expect(res.status()).toBe(303);
  const url = new URL(res.headers().location ?? "");
  expect(`${url.origin}${url.pathname}`).toBe("https://accounts.google.com/o/oauth2/v2/auth");
  const q = url.searchParams;
  expect(q.get("response_type")).toBe("code");
  expect(q.get("client_id")).toBe(CLIENT_ID);
  expect(q.get("scope")).toBe("openid email profile");
  expect(q.get("code_challenge_method")).toBe("S256");
  expect(q.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(q.get("state")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(q.get("nonce")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(REGISTERED_REDIRECTS).toContain(q.get("redirect_uri"));
  const cookie = res.headers()["set-cookie"] ?? "";
  expect(cookie).toMatch(/^__Host-laxcal_oauth=v1\./);
  expect(cookie).toContain("Max-Age=600; Path=/; HttpOnly; Secure; SameSite=Lax");
});

for (const path of ["/app", "/app/start", "/app/no-such-page"]) {
  test(`${path} without a session is 303 to /login`, async ({ request }) => {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status()).toBe(303);
    expect(res.headers().location).toBe("/login");
  });
}

test("a browser sent to /app lands on the sign-in page", async ({ page }) => {
  await page.goto("/app");
  expect(new URL(page.url()).pathname).toBe("/login");
  await expect(page.getByRole("link", { name: "Sign in with Google" })).toBeVisible();
});
