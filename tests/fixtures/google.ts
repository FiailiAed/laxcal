// Copyright 1822 LACROSSE LLC
// A fake Google for the sign-in tests: authorization, token endpoint and JWKS, all in memory.
// Tests NEVER call Google. The RSA keys are generated per run with WebCrypto.
import { base64url, sha256 } from "../../src/platform/crypto.ts";
import type { GoogleEndpoints } from "../../src/platform/google-oidc.ts";

export const FAKE_ENDPOINTS: GoogleEndpoints = {
  authorization: "https://google.test/o/oauth2/v2/auth",
  token: "https://google.test/token",
  jwks: "https://google.test/certs",
};

export const CLIENT_ID = "client-1.apps.googleusercontent.test";
export const REDIRECT_URI = "http://localhost:8787/auth/google/callback";
export const CLIENT_SECRET = "fake-client-secret-for-tests"; // gitleaks:allow (test value)

/** Changes to the ID token for one authorization: claims, header, or the signing key. */
export type Tamper = {
  claims?: Record<string, unknown>;
  header?: Record<string, unknown>;
  /** Sign with a key Google never published, under Google's kid. */
  wrongKey?: boolean;
};

type Grant = { challenge: string; nonce: string; tamper: Tamper; used: boolean };

const enc = (v: unknown) => base64url(new TextEncoder().encode(JSON.stringify(v)));

async function rsaKey() {
  return crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  ) as Promise<CryptoKeyPair>;
}

export async function fakeGoogle(now: () => number) {
  const key = await rsaKey();
  const rogue = await rsaKey();
  const publicJwk = await crypto.subtle.exportKey("jwk", key.publicKey);
  const grants = new Map<string, Grant>();
  const calls = { token: 0, jwks: 0 };
  /** Every token request body, so tests can check what LAXCAL sent. */
  const tokenRequests: URLSearchParams[] = [];
  let next = 0;

  async function sign(claims: Record<string, unknown>, tamper: Tamper): Promise<string> {
    const header = { alg: "RS256", kid: "k1", typ: "JWT", ...tamper.header };
    const input = `${enc(header)}.${enc(claims)}`;
    const sig = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      (tamper.wrongKey ? rogue : key).privateKey,
      new TextEncoder().encode(input),
    );
    return `${input}.${base64url(new Uint8Array(sig))}`;
  }

  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === FAKE_ENDPOINTS.jwks) {
      calls.jwks++;
      return Response.json(
        { keys: [{ ...publicJwk, kid: "k1", alg: "RS256", use: "sig" }] },
        { headers: { "cache-control": "public, max-age=3600" } },
      );
    }
    if (url === FAKE_ENDPOINTS.token) {
      calls.token++;
      const body = new URLSearchParams(String(init?.body ?? ""));
      tokenRequests.push(body);
      const grant = grants.get(body.get("code") ?? "");
      const verifier = body.get("code_verifier") ?? "";
      const ok =
        init?.method === "POST" &&
        body.get("grant_type") === "authorization_code" &&
        body.get("client_id") === CLIENT_ID &&
        body.get("client_secret") === CLIENT_SECRET &&
        body.get("redirect_uri") === REDIRECT_URI &&
        grant !== undefined &&
        !grant.used &&
        base64url(await sha256(verifier)) === grant.challenge;
      if (!ok || !grant) return Response.json({ error: "invalid_grant" }, { status: 400 });
      grant.used = true; // codes are single use
      const t = now();
      const claims = {
        iss: "https://accounts.google.com",
        azp: CLIENT_ID,
        aud: CLIENT_ID,
        sub: "google-sub-1",
        email: "trainer@example.com",
        email_verified: true,
        name: "Test Trainer",
        iat: t,
        exp: t + 3600,
        nonce: grant.nonce,
        ...grant.tamper.claims,
      };
      return Response.json({
        access_token: "fake-access-token",
        expires_in: 3599,
        token_type: "Bearer",
        scope: "openid email profile",
        id_token: await sign(claims, grant.tamper),
      });
    }
    throw new Error(`unexpected fetch in test: ${url}`);
  };

  return {
    fetch: fetch as typeof globalThis.fetch,
    calls,
    tokenRequests,
    /** Google's side of the consent screen: returns the code for the redirect back. */
    authorize(location: string, tamper: Tamper = {}): string {
      const q = new URL(location).searchParams;
      const code = `code-${next++}`;
      grants.set(code, {
        challenge: q.get("code_challenge") ?? "",
        nonce: q.get("nonce") ?? "",
        tamper,
        used: false,
      });
      return code;
    },
  };
}
