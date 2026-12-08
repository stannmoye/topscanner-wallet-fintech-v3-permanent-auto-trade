/**
 * Dependency-light OpenID Connect (Authorization Code + PKCE) engine for the
 * customer Google / Microsoft sign-in programme (Stage O2).
 *
 * Design notes:
 *  - The provider registry and endpoint resolution live in the shared
 *    `shared/oauth-providers.ts` module so the admin console and this engine
 *    agree on endpoints, scopes and the Microsoft tenant/authority.
 *  - No new runtime dependency: signature/claims verification uses the `jose`
 *    library that already ships with the server.
 *  - Fail closed. Every step throws an `OidcError` with a stable `code`; the
 *    caller (customerRoutes) maps the code to a neutral redirect for the client
 *    and never fabricates an identity.
 *  - The `state` value is an HMAC-signed, expiring token carrying the PKCE
 *    verifier, a CSRF nonce and the exact redirect URI. Nothing here trusts a
 *    value the provider or the browser could have tampered with.
 */
import crypto from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey, type JWTPayload } from "jose";
import {
  OAUTH_PROVIDER_DEFINITIONS,
  type OAuthProviderEndpoints,
  type OAuthProviderId,
} from "../../shared/oauth-providers";

/** How long an in-flight authorization transaction stays valid. */
export const OAUTH_STATE_TTL_SECONDS = 600;

export type OidcErrorCode =
  | "provider_unavailable"
  | "state_invalid"
  | "token_exchange_failed"
  | "id_token_invalid"
  | "claims_incomplete";

/** Thrown for every expected OIDC failure so callers can branch on `code`. */
export class OidcError extends Error {
  readonly code: OidcErrorCode;
  constructor(code: OidcErrorCode, message: string) {
    super(message);
    this.name = "OidcError";
    this.code = code;
  }
}

function sessionSecret(): string {
  const value = process.env.SESSION_SECRET?.trim();
  // No fallback: a shared public secret would let anyone forge an OAuth state.
  if (!value) throw new OidcError("state_invalid", "SESSION_SECRET is required to sign OAuth state.");
  return value;
}

function signValue(value: string): string {
  return crypto.createHmac("sha256", sessionSecret()).update(value).digest("base64url");
}

/** A PKCE (RFC 7636) S256 pair: the secret verifier and its public challenge. */
export type PkcePair = { codeVerifier: string; codeChallenge: string };

export function createPkcePair(): PkcePair {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
  return { codeVerifier, codeChallenge };
}

/** The signed payload carried in the OIDC `state` query parameter. */
export type OAuthStatePayload = {
  provider: OAuthProviderId;
  /** CSRF nonce, also mirrored into a short-lived httpOnly cookie. */
  nonce: string;
  /** PKCE code verifier, consumed by the token exchange. */
  codeVerifier: string;
  /** Exact redirect URI used for the authorize + token requests. */
  redirectUri: string;
  issuedAt: number;
  expiresAt: number;
};

/** Create the signed `state` plus the PKCE pair and CSRF nonce for one flow. */
export function createOAuthTransaction(provider: OAuthProviderId, redirectUri: string): {
  state: string;
  nonce: string;
  codeVerifier: string;
  codeChallenge: string;
} {
  const { codeVerifier, codeChallenge } = createPkcePair();
  const nonce = crypto.randomBytes(16).toString("base64url");
  const issuedAt = Math.floor(Date.now() / 1000);
  const payload: OAuthStatePayload = {
    provider,
    nonce,
    codeVerifier,
    redirectUri,
    issuedAt,
    expiresAt: issuedAt + OAUTH_STATE_TTL_SECONDS,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const state = `${encoded}.${signValue(encoded)}`;
  return { state, nonce, codeVerifier, codeChallenge };
}

/** Verify and decode a returned `state`; a `null` result means it must be refused. */
export function verifyOAuthTransaction(state: unknown): OAuthStatePayload | null {
  if (typeof state !== "string") return null;
  const parts = state.split(".");
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;
  const expected = signValue(encoded);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let parsed: OAuthStatePayload;
  try {
    parsed = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as OAuthStatePayload;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  if (typeof parsed.expiresAt !== "number" || parsed.expiresAt <= Math.floor(Date.now() / 1000)) return null;
  if (typeof parsed.nonce !== "string" || typeof parsed.codeVerifier !== "string") return null;
  if (typeof parsed.redirectUri !== "string" || !parsed.redirectUri) return null;
  return parsed;
}

/** Build the provider authorization URL the browser is redirected to. */
export function buildAuthorizeUrl(params: {
  provider: OAuthProviderId;
  endpoints: OAuthProviderEndpoints;
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  nonce: string;
}): string {
  const definition = OAUTH_PROVIDER_DEFINITIONS[params.provider];
  const search = new URLSearchParams({
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    response_type: "code",
    scope: definition.scopes.join(" "),
    state: params.state,
    nonce: params.nonce,
    code_challenge: params.codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `${params.endpoints.authorizationEndpoint}?${search.toString()}`;
}

export type OAuthTokenResponse = {
  id_token?: string;
  access_token?: string;
  token_type?: string;
  expires_in?: number;
  scope?: string;
};

/** Exchange the authorization code for tokens at the provider token endpoint. */
export async function exchangeAuthorizationCode(params: {
  tokenEndpoint: string;
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<OAuthTokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    code_verifier: params.codeVerifier,
  });
  let response: Response;
  try {
    response = await fetch(params.tokenEndpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body,
    });
  } catch (error) {
    throw new OidcError("token_exchange_failed", `Token endpoint unreachable: ${error instanceof Error ? error.message : "network error"}`);
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new OidcError("token_exchange_failed", `Token exchange failed (${response.status})${detail ? `: ${detail.slice(0, 300)}` : ""}`);
  }
  return await response.json() as OAuthTokenResponse;
}

/**
 * Remote JWKS key sets are memoised per URI. `createRemoteJWKSet` already
 * caches the fetched keys internally (with a cooldown), so one set per URI keeps
 * key material shared across requests without re-fetching on every sign-in.
 */
const remoteJwks = new Map<string, JWTVerifyGetKey>();

function jwksFor(jwksUri: string): JWTVerifyGetKey {
  const existing = remoteJwks.get(jwksUri);
  if (existing) return existing;
  const created = createRemoteJWKSet(new URL(jwksUri), { cooldownDuration: 30_000, cacheMaxAge: 600_000 });
  remoteJwks.set(jwksUri, created);
  return created;
}

function issuerMatches(provider: OAuthProviderId, issuer: unknown): boolean {
  if (typeof issuer !== "string") return false;
  if (provider === "google") return issuer === "https://accounts.google.com" || issuer === "accounts.google.com";
  // Microsoft issues IDs from the concrete tenant, even when the authority used
  // for discovery is the shared "common" endpoint.
  return /^https:\/\/login\.microsoftonline\.com\/[^/]+\/v2\.0$/.test(issuer);
}

/**
 * Verify an ID token: signature against the provider JWKS, audience === client
 * id, `exp` (with a small clock tolerance), the expected issuer and the nonce
 * minted for this flow. Throws `OidcError` on any failure.
 */
export async function verifyIdToken(params: {
  provider: OAuthProviderId;
  endpoints: OAuthProviderEndpoints;
  clientId: string;
  idToken: string;
  nonce: string;
}): Promise<JWTPayload> {
  let payload: JWTPayload;
  try {
    ({ payload } = await jwtVerify(params.idToken, jwksFor(params.endpoints.jwksUri), {
      audience: params.clientId,
      clockTolerance: 120,
    }));
  } catch (error) {
    throw new OidcError("id_token_invalid", `ID token verification failed: ${error instanceof Error ? error.message : "unknown error"}`);
  }
  if (!issuerMatches(params.provider, payload.iss)) {
    throw new OidcError("id_token_invalid", "ID token issuer is not recognised for this provider.");
  }
  if (payload.nonce !== params.nonce) {
    throw new OidcError("id_token_invalid", "ID token nonce does not match this sign-in attempt.");
  }
  return payload;
}

/** Fetch the userinfo endpoint as a fallback when no verifiable ID token exists. */
export async function fetchUserInfo(params: {
  userinfoEndpoint: string;
  accessToken: string;
}): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(params.userinfoEndpoint, {
      headers: { authorization: `Bearer ${params.accessToken}`, accept: "application/json" },
    });
  } catch (error) {
    throw new OidcError("claims_incomplete", `Userinfo endpoint unreachable: ${error instanceof Error ? error.message : "network error"}`);
  }
  if (!response.ok) {
    throw new OidcError("claims_incomplete", `Userinfo request failed (${response.status})`);
  }
  const json = await response.json().catch(() => null);
  if (!json || typeof json !== "object") throw new OidcError("claims_incomplete", "Userinfo response was not a JSON object.");
  return json as Record<string, unknown>;
}

export type ProviderIdentity = {
  subject: string;
  email: string;
  emailVerified: boolean;
  givenName: string;
  familyName: string;
  name: string;
};

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readBoolean(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === "string") return value.toLowerCase() === "true";
  return false;
}

/**
 * Reduce raw provider claims to the minimal identity we persist. `emailVerified`
 * follows the provider's own assertion: Google sends `email_verified`; Microsoft
 * does not always include it, so a directory-issued address is treated as
 * verified (the only addresses returned by the token/userinfo endpoints are
 * directory-asserted). Returns `null` when a stable subject is missing.
 */
export function extractProviderIdentity(provider: OAuthProviderId, claims: Record<string, unknown>): ProviderIdentity | null {
  const subject = readString(claims.sub) || readString(claims.oid);
  if (!subject) return null;
  const email = readString(claims.email) || readString(claims.preferred_username);
  const givenName = readString(claims.given_name);
  const familyName = readString(claims.family_name);
  const name = readString(claims.name) || [givenName, familyName].filter(Boolean).join(" ");
  const emailVerified = provider === "google" ? readBoolean(claims.email_verified) : Boolean(email);
  return { subject, email, emailVerified, givenName, familyName, name };
}
