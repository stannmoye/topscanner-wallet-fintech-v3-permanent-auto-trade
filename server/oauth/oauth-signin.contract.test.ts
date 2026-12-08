import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const oidcSource = read("./oidc.ts");
const linkSource = read("./customerLink.ts");
const routesSource = read("./customerRoutes.ts");
const indexSource = read("../../server/_core/index.ts");
const schemaSource = read("../../drizzle/schema.ts");
const migrationSource = read("../../drizzle/0149_customer_social_identities.sql");
const migrationRunnerSource = read("../../scripts/apply-portal-migrations.mjs");

// Stage O2 contract: the OIDC Authorization Code + PKCE engine, the account
// create/link module and the customer routes that wire them into the existing
// portal session. These pin the security-critical behaviours so a later refactor
// cannot quietly weaken them.
describe("Customer Google & Microsoft OIDC sign-in (Stage O2)", () => {
  it("implements a signed, expiring state and an S256 PKCE challenge", () => {
    expect(oidcSource).toContain("export const OAUTH_STATE_TTL_SECONDS = 600;");
    expect(oidcSource).toContain('crypto.createHmac("sha256", sessionSecret()).update(value).digest("base64url")');
    expect(oidcSource).toContain('crypto.createHash("sha256").update(codeVerifier).digest("base64url")');
    expect(oidcSource).toContain("crypto.timingSafeEqual(a, b)");
    expect(oidcSource).toContain('code_challenge_method: "S256"');
    // A returned state must expire and carry the PKCE verifier + CSRF nonce.
    expect(oidcSource).toContain("parsed.expiresAt <= Math.floor(Date.now() / 1000)");
    expect(oidcSource).toContain('typeof parsed.codeVerifier !== "string"');
  });

  it("verifies the ID token with jose against cached JWKS, issuer, audience and nonce", () => {
    expect(oidcSource).toContain("createRemoteJWKSet(new URL(jwksUri)");
    expect(oidcSource).toContain("jwtVerify(params.idToken, jwksFor(params.endpoints.jwksUri)");
    expect(oidcSource).toContain("audience: params.clientId");
    // Microsoft issues from the concrete tenant even under the "common" authority.
    expect(oidcSource).toContain("^https:\\/\\/login\\.microsoftonline\\.com\\/[^/]+\\/v2\\.0$");
    expect(oidcSource).toContain("if (payload.nonce !== params.nonce)");
    // The userinfo endpoint is the fallback when no ID token is returned.
    expect(oidcSource).toContain("export async function fetchUserInfo");
    expect(oidcSource).toContain("export function extractProviderIdentity");
  });

  it("refuses to create or link a customer without a provider-verified email", () => {
    expect(linkSource).toContain("export async function findOrLinkSocialCustomer");
    expect(linkSource).toContain("if (!identity.email || !identity.emailVerified)");
    expect(linkSource).toContain('throw new SocialLinkError("email_unverified"');
    // A closed (anonymised) account is never silently resurrected.
    expect(linkSource).toContain('user.loginMethod === "closed"');
  });

  it("resolves an existing identity, links by verified email, or creates one account", () => {
    expect(linkSource).toContain("eq(customerSocialIdentities.provider, provider), eq(customerSocialIdentities.subject, subject)");
    expect(linkSource).toContain('"oauth_account_linked"');
    expect(linkSource).toContain('"oauth_account_created"');
    expect(linkSource).toContain("openId = `${provider}:${identity.subject}`.slice(0, 64);");
    // A social sign-up is already verified (the provider asserted the email).
    expect(linkSource).toContain("registrationVerified: true, emailVerified: true");
    expect(linkSource).toContain("await provisionSignupCredit(user.id);");
  });

  it("exposes the provider list, the start redirect and the callback route", () => {
    expect(routesSource).toContain('app.get("/api/customer/oauth/providers"');
    expect(routesSource).toContain('app.get("/api/customer/oauth/:provider/start"');
    expect(routesSource).toContain('app.get("/api/customer/oauth/:provider/callback"');
    // Only enabled + fully-configured providers are offered (fail closed).
    expect(routesSource).toContain("config.enabled && Boolean(config.clientId.trim()) && Boolean(config.clientSecret.trim())");
    expect(routesSource).toContain('scope: "customer-oauth-start"');
    expect(routesSource).toContain('scope: "customer-oauth-callback"');
  });

  it("verifies state + nonce and redirects with a neutral error or a success", () => {
    expect(routesSource).toContain("verifyOAuthTransaction(state)");
    expect(routesSource).toContain("nonce !== transaction.nonce");
    expect(routesSource).toContain("`/customer?oauth_error=${encodeURIComponent(code)}`");
    expect(routesSource).toContain("`/customer?oauth=complete&provider=${encodeURIComponent(provider)}`");
  });

  it("issues the normal portal session and records the sign-in like email/password", () => {
    expect(routesSource).toContain("deps.setLocalSession(req, res, user, device.deviceKey)");
    expect(routesSource).toContain("deps.registerLoginDevice(req, user.id, undefined)");
    expect(routesSource).toContain('deps.recordAuthAnalytics(req, res, created ? "signup" : "login", user.id, "customer")');
    expect(routesSource).toContain('deps.recordSignInActivityEvent(req, user, created ? "signup" : "login", "customer", device.deviceName)');
    expect(indexSource).toContain('import { registerCustomerOAuthRoutes } from "../oauth/customerRoutes";');
    expect(indexSource).toContain("registerCustomerOAuthRoutes(app, { setLocalSession, registerLoginDevice, recordAuthAnalytics, recordSignInActivityEvent });");
  });

  it("persists durable identity links through a registered migration", () => {
    expect(schemaSource).toContain('export const customerSocialIdentities = mysqlTable("customer_social_identities"');
    expect(schemaSource).toContain('providerSubjectUnique: uniqueIndex("customer_social_identity_provider_subject_idx")');
    expect(migrationSource).toContain("CREATE TABLE IF NOT EXISTS `customer_social_identities`");
    expect(migrationRunnerSource).toContain('"0149_customer_social_identities.sql"');
  });
});
