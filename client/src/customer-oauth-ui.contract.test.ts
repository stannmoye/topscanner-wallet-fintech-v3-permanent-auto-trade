import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Stage O3 of the Google/Microsoft customer sign-in programme
// (docs/OAUTH_SIGN_IN_ROADMAP.md): the auth screen must offer Google and
// Microsoft social buttons, navigate to the server start route, and surface an
// `?oauth_error=…` code from a failed round-trip. The server side (O2) already
// fails closed and redirects back with a neutral code, so these tests pin the
// client wiring and the shared contract between the two.

const authScreen = readFileSync(new URL("./components/CustomerAuthScreen.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./customer-auth.css", import.meta.url), "utf8");
const routes = readFileSync(new URL("../../server/oauth/customerRoutes.ts", import.meta.url), "utf8");
const registry = readFileSync(new URL("../../shared/oauth-providers.ts", import.meta.url), "utf8");

describe("customer OAuth sign-in UI (Stage O3)", () => {
  it("offers Google and Microsoft, and only the registry providers", () => {
    // The shared registry is the single source of truth for which providers exist.
    expect(registry).toContain('export const OAUTH_PROVIDER_IDS = ["google", "microsoft"] as const;');
    expect(registry).not.toContain('"apple"');

    expect(authScreen).toContain("const SOCIAL_PROVIDERS");
    expect(authScreen).toContain('{ id: "google", label: "Google" }');
    expect(authScreen).toContain('{ id: "microsoft", label: "Microsoft" }');
    // The choices are typed against the shared registry id.
    expect(authScreen).toContain('import type { OAuthProviderId } from "@shared/oauth-providers";');
  });

  it("renders provider buttons that navigate to the server start route", () => {
    expect(authScreen).toContain("const startSocialSignIn = (provider: OAuthProviderId)");
    expect(authScreen).toContain("window.location.href = `/api/customer/oauth/${provider}/start`;");
    expect(authScreen).toContain('className="cust-auth-social" role="group" aria-label="Continue with a provider"');
    expect(authScreen).toContain('className="cust-auth-social-btn"');
  });

  it("renders the official Google and Microsoft marks", () => {
    expect(authScreen).toContain("function GoogleMark()");
    expect(authScreen).toContain("function MicrosoftMark()");
    expect(authScreen).toContain("const PROVIDER_MARKS: Record<OAuthProviderId, () => ReactElement>");
    expect(authScreen).toContain("google: GoogleMark");
    expect(authScreen).toContain("microsoft: MicrosoftMark");
  });

  it("surfaces a failed round-trip from ?oauth_error= without enumerating accounts", () => {
    expect(authScreen).toContain("new URLSearchParams(window.location.search)");
    expect(authScreen).toContain('const oauthError = params.get("oauth_error");');
    expect(authScreen).toContain("setError(OAUTH_ERROR_MESSAGES[oauthError] ?? OAUTH_ERROR_FALLBACK);");
    // Strip the query so a refresh starts clean.
    expect(authScreen).toContain("window.history.replaceState({}, \"\", window.location.pathname);");
    // Every code the server can redirect with has a friendly, non-enumerating message.
    for (const code of [
      "provider_unavailable",
      "provider_unsupported",
      "state_invalid",
      "device_blocked",
      "email_unverified",
      "account_closed",
      "signin_failed",
    ]) {
      expect(authScreen).toContain(`${code}:`);
    }
  });

  it("matches the server routes it calls", () => {
    expect(routes).toContain('app.get("/api/customer/oauth/providers"');
    expect(routes).toContain('app.get("/api/customer/oauth/:provider/start"');
    expect(routes).toContain('app.get("/api/customer/oauth/:provider/callback"');
    expect(routes).toContain("/customer?oauth=complete&provider=");
    expect(routes).toContain("oauth_error=");
  });

  it("styles the reference card controls", () => {
    for (const selector of [
      ".cust-auth-tabs",
      ".cust-auth-tabs button.is-active",
      ".cust-auth-remember",
      ".cust-auth-forgot",
      ".cust-auth-submit",
      ".cust-auth-or",
      ".cust-auth-social",
      ".cust-auth-social-btn",
      ".cust-auth-social-mark",
      ".cust-auth-switch",
    ]) {
      expect(css).toContain(selector);
    }
  });

  it("drops the proof-point chips below the card on phones", () => {
    // Phones stack the hero, so the chips must come AFTER the credential card:
    // the sign-in region is then the first thing below the headline and the
    // customer need not scroll past four tiles to reach it. On wider screens the
    // chips stay in the left column under the copy (the .cust-auth-hero-main
    // wrapper reproduces that desktop stack).
    expect(authScreen).toContain('className="cust-auth-hero-main"');
    expect(authScreen).toContain('className="cust-auth-hero-chips"');
    expect(css).toContain(".cust-auth-hero-main{display:grid;gap:32px;max-width:660px}");
    expect(css).toContain(".cust-auth-hero-main{display:contents}");
    expect(css).toContain(".cust-auth-form-panel{order:2}");
    expect(css).toContain(".cust-auth-hero-chips{order:3}");
  });
});
