// Copyright 1822 LACROSSE LLC
// Google sign-in: OpenID Connect authorization code flow with PKCE, state and nonce (AC-4.1).
// No auth vendor and no dependency (PLAN section 5): the RS256 ID token is verified with WebCrypto.
//
// Sources, checked 2026-12-31 (CF1):
// - Endpoints and JWKS: Google's discovery document,
//   https://accounts.google.com/.well-known/openid-configuration
//   (issuer https://accounts.google.com, id_token_signing_alg_values_supported [RS256],
//   code_challenge_methods_supported [plain, S256], token_endpoint_auth_methods_supported
//   [client_secret_post, client_secret_basic]).
// - Request parameters and ID token checks (signature with the jwks_uri keys; iss is
//   "https://accounts.google.com" or "accounts.google.com"; aud is the client ID; exp not passed;
//   nonce compared by the app; sub, not email, is the user's ID):
//   https://developers.google.com/identity/openid-connect/openid-connect
// - PKCE (code_verifier 43 to 128 unreserved characters, code_challenge = BASE64URL(SHA256(verifier)),
//   method S256, code_verifier sent with the token request):
//   https://developers.google.com/identity/protocols/oauth2/native-app
// - Keys may be cached per the HTTP cache directives of the JWKS response (same OIDC page).
import { base64url, fromBase64url, safeEqual, sha256 } from "./crypto.ts";
import type { Env } from "./env.ts";

/** Pinned from the discovery document above. Tests replace them; they never call Google. */
export const GOOGLE_ENDPOINTS = {
  authorization: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  jwks: "https://www.googleapis.com/oauth2/v3/certs",
} as const;

export type GoogleEndpoints = { authorization: string; token: string; jwks: string };

export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"] as const;

/** PLAN 9.3: exactly these scopes at sign-in. NEVER broader. */
export const SIGN_IN_SCOPE = "openid email profile";

/** Allowed clock difference with Google, in seconds, for exp and iat. */
export const CLOCK_SKEW = 60;

export type GoogleConfig = { clientId: string; clientSecret: string; redirectUri: string };

/** The sign-in configuration, or null when any part is missing (fail closed, never fall back). */
export function googleConfig(env: Env): GoogleConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID;
  const clientSecret = env.GOOGLE_CLIENT_SECRET;
  const redirectUri = env.GOOGLE_REDIRECT_URI;
  if (!clientId || !clientSecret || !redirectUri) return null;
  return { clientId, clientSecret, redirectUri };
}

/** PKCE S256 challenge for a verifier. */
export async function pkceChallenge(verifier: string): Promise<string> {
  return base64url(await sha256(verifier));
}

export type Identity = { sub: string; email: string; name: string | null };

/** Why a sign-in failed. A fixed code: safe to log, carries no token, code or email. */
export type SignInFailure =
  | "token_request"
  | "token_response"
  | "jwt_format"
  | "jwt_alg"
  | "jwks"
  | "unknown_kid"
  | "signature"
  | "iss"
  | "aud"
  | "exp"
  | "iat"
  | "nonce"
  | "sub"
  | "email_unverified";

export type SignInResult = { ok: true; identity: Identity } | { ok: false; reason: SignInFailure };

export type GoogleDeps = {
  fetch: typeof fetch;
  /** Unix seconds. */
  now: () => number;
  endpoints?: GoogleEndpoints;
};

type Jwk = { kid?: unknown; kty?: unknown; n?: unknown; e?: unknown; alg?: unknown; use?: unknown };

const KEY_TTL_DEFAULT = 3600;
const KEY_TTL_MIN = 60;
const KEY_TTL_MAX = 86_400;
/** An unknown kid refetches the keys at most this often, in seconds. */
const REFETCH_MIN = 60;

function maxAge(cacheControl: string | null): number {
  const m = /(?:^|,)\s*max-age=(\d+)/i.exec(cacheControl ?? "");
  const n = m ? Number(m[1]) : KEY_TTL_DEFAULT;
  return Math.min(KEY_TTL_MAX, Math.max(KEY_TTL_MIN, n));
}

function decodeJson(part: string): Record<string, unknown> | null {
  const bytes = fromBase64url(part);
  if (!bytes) return null;
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function createGoogleOidc(deps: GoogleDeps) {
  const endpoints = deps.endpoints ?? GOOGLE_ENDPOINTS;
  // JWKS cache, per app instance (one per Worker isolate).
  let keys = new Map<string, CryptoKey>();
  let expiresAt = 0;
  let fetchedAt = Number.NEGATIVE_INFINITY;

  async function loadKeys(): Promise<boolean> {
    fetchedAt = deps.now();
    let res: Response;
    try {
      res = await deps.fetch(endpoints.jwks, { signal: AbortSignal.timeout(5000) });
    } catch {
      return false;
    }
    if (!res.ok) return false;
    const body = (await res.json().catch(() => null)) as { keys?: unknown } | null;
    if (!body || !Array.isArray(body.keys)) return false;
    const next = new Map<string, CryptoKey>();
    for (const k of body.keys as Jwk[]) {
      if (typeof k.kid !== "string" || k.kty !== "RSA") continue;
      if (typeof k.n !== "string" || typeof k.e !== "string") continue;
      if (k.alg !== undefined && k.alg !== "RS256") continue;
      if (k.use !== undefined && k.use !== "sig") continue;
      try {
        const key = await crypto.subtle.importKey(
          "jwk",
          { kty: "RSA", n: k.n, e: k.e, alg: "RS256", ext: true },
          { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
          false,
          ["verify"],
        );
        next.set(k.kid, key);
      } catch {
        // A key that does not import is skipped; a token signed with it fails as unknown_kid.
      }
    }
    keys = next;
    expiresAt = deps.now() + maxAge(res.headers.get("cache-control"));
    return true;
  }

  /** The verification key for a kid: cached, refetched when stale or when the kid is new. */
  async function keyFor(kid: string): Promise<CryptoKey | "jwks" | "unknown_kid"> {
    const now = deps.now();
    const stale = now >= expiresAt;
    if (stale || (!keys.has(kid) && now - fetchedAt >= REFETCH_MIN)) {
      if (!(await loadKeys()) && stale) return "jwks";
    }
    return keys.get(kid) ?? "unknown_kid";
  }

  /** Verifies an ID token (AC-4.1): RS256 signature, iss, aud, exp, iat, nonce, email_verified. */
  async function verifyIdToken(
    idToken: string,
    cfg: GoogleConfig,
    nonce: string,
  ): Promise<SignInResult> {
    const parts = idToken.split(".");
    if (parts.length !== 3) return { ok: false, reason: "jwt_format" };
    const [h = "", p = "", s = ""] = parts;
    const header = decodeJson(h);
    const payload = decodeJson(p);
    const signature = fromBase64url(s);
    if (!header || !payload || !signature) return { ok: false, reason: "jwt_format" };
    // Only RS256: never "none", never an HMAC algorithm keyed with public material.
    if (header.alg !== "RS256") return { ok: false, reason: "jwt_alg" };
    if (typeof header.kid !== "string") return { ok: false, reason: "unknown_kid" };
    const key = await keyFor(header.kid);
    if (typeof key === "string") return { ok: false, reason: key };
    const valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      signature,
      new TextEncoder().encode(`${h}.${p}`),
    );
    if (!valid) return { ok: false, reason: "signature" };

    const now = deps.now();
    if (!GOOGLE_ISSUERS.some((i) => i === payload.iss)) return { ok: false, reason: "iss" };
    const aud = payload.aud;
    const audOk =
      aud === cfg.clientId || (Array.isArray(aud) && aud.length === 1 && aud[0] === cfg.clientId);
    if (!audOk) return { ok: false, reason: "aud" };
    if (typeof payload.exp !== "number" || now > payload.exp + CLOCK_SKEW) {
      return { ok: false, reason: "exp" };
    }
    if (typeof payload.iat === "number" && payload.iat > now + CLOCK_SKEW) {
      return { ok: false, reason: "iat" };
    }
    if (typeof payload.nonce !== "string" || !(await safeEqual(payload.nonce, nonce))) {
      return { ok: false, reason: "nonce" };
    }
    if (typeof payload.sub !== "string" || payload.sub === "" || payload.sub.length > 255) {
      return { ok: false, reason: "sub" };
    }
    // Google documents the claim as a boolean; its own example shows the string "true".
    const verified = payload.email_verified === true || payload.email_verified === "true";
    if (typeof payload.email !== "string" || payload.email === "" || !verified) {
      return { ok: false, reason: "email_unverified" };
    }
    const name = typeof payload.name === "string" && payload.name !== "" ? payload.name : null;
    return { ok: true, identity: { sub: payload.sub, email: payload.email, name } };
  }

  return {
    /** The URL that starts sign-in at Google. */
    authorizationUrl(
      cfg: GoogleConfig,
      flow: { state: string; nonce: string; codeChallenge: string },
    ): string {
      const q = new URLSearchParams({
        client_id: cfg.clientId,
        redirect_uri: cfg.redirectUri,
        response_type: "code",
        scope: SIGN_IN_SCOPE,
        state: flow.state,
        nonce: flow.nonce,
        code_challenge: flow.codeChallenge,
        code_challenge_method: "S256",
      });
      return `${endpoints.authorization}?${q}`;
    },

    /**
     * Exchanges the code (with the PKCE verifier and the client secret) and verifies the ID token.
     * The access token in the response is never read, stored or logged.
     */
    async signIn(
      cfg: GoogleConfig,
      flow: { code: string; verifier: string; nonce: string },
    ): Promise<SignInResult> {
      let res: Response;
      try {
        res = await deps.fetch(endpoints.token, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code: flow.code,
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            redirect_uri: cfg.redirectUri,
            grant_type: "authorization_code",
            code_verifier: flow.verifier,
          }),
          signal: AbortSignal.timeout(5000),
        });
      } catch {
        return { ok: false, reason: "token_request" };
      }
      if (!res.ok) return { ok: false, reason: "token_request" };
      const body = (await res.json().catch(() => null)) as { id_token?: unknown } | null;
      if (!body || typeof body.id_token !== "string")
        return { ok: false, reason: "token_response" };
      return verifyIdToken(body.id_token, cfg, flow.nonce);
    },
  };
}

export type GoogleOidc = ReturnType<typeof createGoogleOidc>;
