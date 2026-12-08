import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { allAdminNavigationItems } from "./admin-navigation";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const sharedSource = read("../../shared/oauth-providers.ts");
const serverSettingsSource = read("../../server/oauth/settings.ts");
const routersSource = read("../../server/routers.ts");
const componentSource = read("./components/AdminOAuthSettings.tsx");
const appSource = read("./App.tsx");

// Google + Microsoft customer sign-in is configured from the admin console and
// its secrets must never reach the browser. These contracts pin the pieces that
// guarantee that boundary plus the admin wiring.
describe("Google & Microsoft sign-in admin configuration", () => {
  it("declares exactly the Google and Microsoft providers in one shared registry", () => {
    expect(sharedSource).toContain('export const OAUTH_PROVIDER_IDS = ["google", "microsoft"] as const;');
    expect(sharedSource).toContain('export const OAUTH_PROVIDERS_STORAGE_KEY = "oauth.providers";');
    expect(sharedSource).toContain("export const OAUTH_PROVIDER_DEFINITIONS");
    expect(sharedSource).toContain("authorizationEndpoint");
    expect(sharedSource).toContain("jwksUri");
  });

  it("never returns a raw client secret in the administrator read projection", () => {
    // The view exposes a configured flag + masked hint, not the secret itself.
    expect(sharedSource).toContain("clientSecretConfigured: Boolean(config.clientSecret.trim())");
    expect(sharedSource).toContain("clientSecretHint: maskOAuthClientSecret(config.clientSecret)");
    expect(sharedSource).toContain('return "••••••" + value.slice(-4);');
    // The admin view type must not carry the raw secret field.
    const viewType = sharedSource.slice(
      sharedSource.indexOf("export type AdminOAuthProviderView"),
      sharedSource.indexOf("export type AdminOAuthSettingsView"),
    );
    expect(viewType).not.toContain("clientSecret: string");
    expect(viewType).toContain("clientSecretConfigured: boolean");
  });

  it("keeps an unchanged secret when an administrator edits other fields", () => {
    expect(serverSettingsSource).toContain("setAppSetting(OAUTH_PROVIDERS_STORAGE_KEY");
    expect(serverSettingsSource).toContain("clientSecret: entry.clientSecret.trim() ? entry.clientSecret : existing.clientSecret");
    expect(serverSettingsSource).toContain("export async function getAdminOAuthProviderSettings");
    expect(serverSettingsSource).toContain("export async function saveAdminOAuthProviderSettings");
  });

  it("audits every provider configuration change", () => {
    expect(serverSettingsSource).toContain('action: "oauth_providers_updated"');
    expect(serverSettingsSource).toContain('entityType: "oauth_providers"');
  });

  it("exposes the masked query and the validated update mutation to administrators", () => {
    expect(routersSource).toContain("oauthProviderSettings: adminProcedure.query(() => getAdminOAuthProviderSettings())");
    expect(routersSource).toContain("updateOAuthProviderSettings: adminProcedure.input(oauthProviderSettingsInput).mutation");
    expect(routersSource).toContain("validateOAuthProviderSettingsInput(input)");
  });

  it("gives the console credential fields, a write-only secret and the callback URL", () => {
    expect(componentSource).toContain("trpc.adminOperations.oauthProviderSettings.useQuery");
    expect(componentSource).toContain("trpc.adminOperations.updateOAuthProviderSettings.useMutation");
    expect(componentSource).toContain('type="password"');
    expect(componentSource).toContain("`${origin}/api/customer/oauth/${id}/callback`");
    expect(componentSource).toContain("leave blank to keep");
  });

  it("registers the console as an admin destination and mounts it", () => {
    const target = allAdminNavigationItems.find((item) => item.target === "oauthProviders");
    expect(target?.label).toBe("Google & Microsoft Sign-in");
    expect(appSource).toContain('const AdminOAuthSettings = lazy(');
    expect(appSource).toContain('section==="oauthProviders"&&');
  });
});
