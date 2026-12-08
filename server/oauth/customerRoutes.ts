/**
 * Customer Google / Microsoft sign-in routes (Stage O2).
 *
 *  - `GET /api/customer/oauth/providers`       → the currently usable providers
 *  - `GET /api/customer/oauth/:provider/start` → sets the CSRF nonce cookie and
 *                                                302-redirects to the provider
 *  - `GET /api/customer/oauth/:provider/callback` → verifies state + ID token,
 *                                                creates/links the customer and
 *                                                issues the normal portal session
 *
 * Every failure path redirects back to the customer portal with a neutral
 * `?oauth_error=…` code; no partial session is ever issued.
 */
import type { Express, Request, Response } from "express";
import { parse as parseCookieHeader } from "cookie";
import {
  OAUTH_PROVIDER_IDS,
  isOAuthProviderId,
  resolveOAuthProviderEndpoints,
  type OAuthProviderId,
} from "../../shared/oauth-providers";
import { getStoredOAuthProviderSettings } from "./settings";
import {
  OidcError,
  buildAuthorizeUrl,
  createOAuthTransaction,
  exchangeAuthorizationCode,
  extractProviderIdentity,
  fetchUserInfo,
  verifyIdToken,
  verifyOAuthTransaction,
} from "./oidc";
import { SocialLinkError, findOrLinkSocialCustomer } from "./customerLink";
import { configuredAuthRateLimitStore, createAuthRateLimiter } from "../_core/authRateLimit";
import { openTransactionConsoleSession } from "../transactionConsole";
import { warmCustomerDeskCatalogues } from "../deskCatalogueWarmup";
import { resolveCustomerPackageName } from "../db";

const STATE_COOKIE = "arbitrade_customer_oauth";

type SessionUser = { id: number; authVersion?: number | null; name?: string | null; email?: string | null; role?: string | null };

export type CustomerOAuthDeps = {
  setLocalSession: (req: Request, res: Response, user: { id: number; authVersion?: number }, deviceKey?: string | null) => void;
  registerLoginDevice: (req: Request, userId: number, device: unknown) => Promise<{ deviceKey: string; deviceName: string; blocked: boolean }>;
  recordAuthAnalytics: (req: Request, res: Response, eventType: "login" | "signup", userId: number, source: string) => void;
  recordSignInActivityEvent: (req: Request, user: SessionUser, eventType: "login" | "signup", source: "customer" | "admin", deviceName?: string | null) => void;
};

function appOrigin(req: Request): string {
  return process.env.PUBLIC_APP_URL?.replace(/\/$/, "") || `${req.protocol}://${req.get("host")}`;
}

function callbackUri(req: Request, provider: OAuthProviderId): string {
  return `${appOrigin(req)}/api/customer/oauth/${provider}/callback`;
}

const STATE_COOKIE_OPTIONS = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/" };

/** Send the browser back to the portal with a neutral, non-enumerating error code. */
function redirectError(res: Response, code: string): void {
  res.redirect(302, `/customer?oauth_error=${encodeURIComponent(code)}`);
}

export function registerCustomerOAuthRoutes(app: Express, deps: CustomerOAuthDeps): void {
  const providersRateLimit = createAuthRateLimiter({ windowMs: 60_000, max: 60, message: "Too many requests. Try again shortly.", store: configuredAuthRateLimitStore, scope: "customer-oauth-providers" });
  const startRateLimit = createAuthRateLimiter({ windowMs: 15 * 60_000, max: 30, message: "Too many sign-in attempts. Try again later.", store: configuredAuthRateLimitStore, scope: "customer-oauth-start" });
  const callbackRateLimit = createAuthRateLimiter({ windowMs: 15 * 60_000, max: 60, message: "Too many sign-in attempts. Try again later.", store: configuredAuthRateLimitStore, scope: "customer-oauth-callback" });

  // Public list of providers the customer may currently use. Secrets never appear
  // here; only enabled + fully-configured providers are offered (fail closed).
  app.get("/api/customer/oauth/providers", providersRateLimit, async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const settings = await getStoredOAuthProviderSettings();
      const providers = OAUTH_PROVIDER_IDS
        .filter((id) => {
          const config = settings[id];
          return config.enabled && Boolean(config.clientId.trim()) && Boolean(config.clientSecret.trim());
        })
        .map((id) => ({ id, label: id === "google" ? "Google" : "Microsoft" }));
      return res.json({ providers });
    } catch {
      return res.json({ providers: [] });
    }
  });

  app.get("/api/customer/oauth/:provider/start", startRateLimit, async (req, res) => {
    const provider = req.params.provider;
    if (!isOAuthProviderId(provider)) return redirectError(res, "provider_unsupported");
    try {
      const settings = await getStoredOAuthProviderSettings();
      const config = settings[provider];
      if (!config.enabled || !config.clientId.trim() || !config.clientSecret.trim()) return redirectError(res, "provider_unavailable");
      const endpoints = resolveOAuthProviderEndpoints(provider, config.tenant);
      const redirectUri = callbackUri(req, provider);
      const transaction = createOAuthTransaction(provider, redirectUri);
      res.cookie(STATE_COOKIE, transaction.nonce, { ...STATE_COOKIE_OPTIONS, maxAge: 10 * 60 * 1000 });
      const authorizeUrl = buildAuthorizeUrl({
        provider,
        endpoints,
        clientId: config.clientId,
        redirectUri,
        state: transaction.state,
        codeChallenge: transaction.codeChallenge,
        nonce: transaction.nonce,
      });
      return res.redirect(302, authorizeUrl);
    } catch (error) {
      console.error("[OAuth] start failed", error instanceof Error ? error.name : "UnknownError");
      return redirectError(res, "provider_unavailable");
    }
  });

  app.get("/api/customer/oauth/:provider/callback", callbackRateLimit, async (req, res) => {
    const provider = req.params.provider;
    if (!isOAuthProviderId(provider)) return redirectError(res, "provider_unsupported");

    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const nonce = parseCookieHeader(req.headers.cookie ?? "")[STATE_COOKIE] ?? "";
    res.clearCookie(STATE_COOKIE, { ...STATE_COOKIE_OPTIONS });

    const transaction = verifyOAuthTransaction(state);
    if (!transaction || transaction.provider !== provider || !nonce || nonce !== transaction.nonce) {
      return redirectError(res, "state_invalid");
    }

    try {
      const settings = await getStoredOAuthProviderSettings();
      const config = settings[provider];
      if (!config.enabled || !config.clientId.trim() || !config.clientSecret.trim()) return redirectError(res, "provider_unavailable");
      const endpoints = resolveOAuthProviderEndpoints(provider, config.tenant);

      const tokens = await exchangeAuthorizationCode({
        tokenEndpoint: endpoints.tokenEndpoint,
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        code,
        redirectUri: transaction.redirectUri,
        codeVerifier: transaction.codeVerifier,
      });

      // Prefer the cryptographically verified ID token; fall back to the userinfo
      // endpoint only when the provider returned no ID token.
      let claims: Record<string, unknown>;
      if (tokens.id_token) {
        claims = await verifyIdToken({ provider, endpoints, clientId: config.clientId, idToken: tokens.id_token, nonce: transaction.nonce });
      } else if (tokens.access_token) {
        claims = await fetchUserInfo({ userinfoEndpoint: endpoints.userinfoEndpoint, accessToken: tokens.access_token });
      } else {
        throw new OidcError("claims_incomplete", "The provider returned neither an ID token nor an access token.");
      }

      // Microsoft ID tokens frequently omit `email`; enrich from userinfo so a
      // directory-asserted address is available for the verified-email link.
      let identity = extractProviderIdentity(provider, claims);
      if (tokens.access_token && (!identity || !identity.email)) {
        try {
          const info = await fetchUserInfo({ userinfoEndpoint: endpoints.userinfoEndpoint, accessToken: tokens.access_token });
          const merged = { ...claims, ...info, sub: claims.sub ?? info.sub };
          identity = extractProviderIdentity(provider, merged) ?? identity;
        } catch { /* keep the ID-token identity when userinfo is unavailable */ }
      }
      if (!identity) throw new OidcError("claims_incomplete", "The provider did not return a stable identity.");

      const { user, created } = await findOrLinkSocialCustomer({ provider, identity });
      const device = await deps.registerLoginDevice(req, user.id, undefined);
      if (device.blocked) return redirectError(res, "device_blocked");

      deps.setLocalSession(req, res, user, device.deviceKey);
      warmCustomerDeskCatalogues();
      deps.recordAuthAnalytics(req, res, created ? "signup" : "login", user.id, "customer");
      deps.recordSignInActivityEvent(req, user, created ? "signup" : "login", "customer", device.deviceName);
      try {
        await openTransactionConsoleSession(req, res, user.id);
      } catch (error) {
        console.error("[OAuth] Transaction console setup failed after social sign-in:", error instanceof Error ? error.name : "UnknownError");
      }
      try {
        await resolveCustomerPackageName(user.id);
      } catch { /* package summary is non-essential for the redirect */ }
      return res.redirect(302, `/customer?oauth=complete&provider=${encodeURIComponent(provider)}`);
    } catch (error) {
      const code2 = error instanceof OidcError || error instanceof SocialLinkError ? error.code : "signin_failed";
      console.error("[OAuth] callback failed", { provider, code: code2, name: error instanceof Error ? error.name : "UnknownError" });
      return redirectError(res, code2);
    }
  });
}
