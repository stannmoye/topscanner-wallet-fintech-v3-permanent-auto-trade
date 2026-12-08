/**
 * Canonical registry and settings model for customer social sign-in
 * (Google + Microsoft OpenID Connect).
 *
 * This module is shared by the server (OIDC engine, admin settings persistence)
 * and the client (admin console). It is deliberately dependency-free so it can
 * be imported from either side of the boundary.
 *
 * Nothing here stores or transmits a secret to the browser: the admin read view
 * (`buildAdminOAuthSettingsView`) replaces every client secret with a masked
 * hint, and the raw secret is write-only through the admin update mutation.
 */

export const OAUTH_PROVIDER_IDS = ["google", "microsoft"] as const;
export type OAuthProviderId = (typeof OAUTH_PROVIDER_IDS)[number];

/** Row key in the `app_settings` key/value registry that holds this document. */
export const OAUTH_PROVIDERS_STORAGE_KEY = "oauth.providers";

/** Microsoft multi-tenant workspaces use the shared "common" authority by default. */
export const MICROSOFT_DEFAULT_TENANT = "common";

export type OAuthProviderEndpoints = {
  issuer: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  jwksUri: string;
  userinfoEndpoint: string;
};

export type OAuthProviderDefinition = {
  id: OAuthProviderId;
  label: string;
  description: string;
  scopes: string[];
  /** Default tenant/authority. `null` for single-tenant providers (Google). */
  defaultTenant: string | null;
  /** Whether the administrator must supply a tenant/authority value. */
  tenantRequired: boolean;
  setupDocumentationUrl: string;
  /** Build the concrete OIDC endpoints for a given tenant (ignored when single-tenant). */
  endpoints: (tenant: string) => OAuthProviderEndpoints;
};

const MICROSOFT_TENANT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,99}$/;

/** Normalise a Microsoft tenant/authority value; returns "" when unusable. */
export function normalizeMicrosoftTenant(value: unknown): string {
  const candidate = typeof value === "string" ? value.trim() : "";
  if (!candidate || !MICROSOFT_TENANT_PATTERN.test(candidate)) return "";
  return candidate;
}

export const OAUTH_PROVIDER_DEFINITIONS: Record<OAuthProviderId, OAuthProviderDefinition> = {
  google: {
    id: "google",
    label: "Google",
    description: "Customers sign in or sign up with their Google Account.",
    scopes: ["openid", "email", "profile"],
    defaultTenant: null,
    tenantRequired: false,
    setupDocumentationUrl: "https://developers.google.com/identity/protocols/oauth2/openid-connect",
    endpoints: () => ({
      issuer: "https://accounts.google.com",
      authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenEndpoint: "https://oauth2.googleapis.com/token",
      jwksUri: "https://www.googleapis.com/oauth2/v3/certs",
      userinfoEndpoint: "https://openidconnect.googleapis.com/v1/userinfo",
    }),
  },
  microsoft: {
    id: "microsoft",
    label: "Microsoft",
    description: "Customers sign in or sign up with their Microsoft account.",
    // `offline_access` is requested so the token exchange can refresh, but only
    // the identity is consumed — no Microsoft data is stored beyond identity.
    scopes: ["openid", "email", "profile", "offline_access"],
    defaultTenant: MICROSOFT_DEFAULT_TENANT,
    tenantRequired: true,
    setupDocumentationUrl: "https://learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow",
    endpoints: (tenant) => {
      const resolved = normalizeMicrosoftTenant(tenant) || MICROSOFT_DEFAULT_TENANT;
      return {
        issuer: `https://login.microsoftonline.com/${resolved}/v2.0`,
        authorizationEndpoint: `https://login.microsoftonline.com/${resolved}/oauth2/v2.0/authorize`,
        tokenEndpoint: `https://login.microsoftonline.com/${resolved}/oauth2/v2.0/token`,
        jwksUri: `https://login.microsoftonline.com/${resolved}/discovery/v2.0/keys`,
        userinfoEndpoint: "https://graph.microsoft.com/oidc/userinfo",
      };
    },
  },
};

export function isOAuthProviderId(value: unknown): value is OAuthProviderId {
  return OAUTH_PROVIDER_IDS.includes(value as OAuthProviderId);
}

export function getOAuthProviderDefinition(id: OAuthProviderId): OAuthProviderDefinition {
  return OAUTH_PROVIDER_DEFINITIONS[id];
}

export function resolveOAuthProviderEndpoints(id: OAuthProviderId, tenant: string): OAuthProviderEndpoints {
  return OAUTH_PROVIDER_DEFINITIONS[id].endpoints(tenant);
}

export type OAuthProviderConfig = {
  enabled: boolean;
  clientId: string;
  /** Stored server-side only. Never returned to the client by the admin read API. */
  clientSecret: string;
  /** Microsoft tenant/authority. Empty for single-tenant providers. */
  tenant: string;
};

export type OAuthProviderSettings = Record<OAuthProviderId, OAuthProviderConfig>;

export const DEFAULT_OAUTH_PROVIDER_SETTINGS: OAuthProviderSettings = {
  google: { enabled: false, clientId: "", clientSecret: "", tenant: "" },
  microsoft: { enabled: false, clientId: "", clientSecret: "", tenant: MICROSOFT_DEFAULT_TENANT },
};

/**
 * Administrator-facing, secret-free projection of the settings. The raw client
 * secret is replaced by a "configured" flag and a masked hint.
 */
export type AdminOAuthProviderView = {
  id: OAuthProviderId;
  label: string;
  description: string;
  enabled: boolean;
  clientId: string;
  clientSecretConfigured: boolean;
  clientSecretHint: string;
  tenant: string;
  tenantRequired: boolean;
  setupDocumentationUrl: string;
  /** Enabled AND fully configured — the provider can actually be offered. */
  usable: boolean;
};

export type AdminOAuthSettingsView = {
  storageKey: string;
  providers: AdminOAuthProviderView[];
};

const CLIENT_ID_MAX = 400;
const CLIENT_SECRET_MAX = 2000;
const TENANT_MAX = 120;

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function readString(value: unknown, fallback: string, maxLength: number): string {
  return typeof value === "string" ? value.slice(0, maxLength) : fallback;
}

export function normalizeOAuthProviderSettings(value: unknown): OAuthProviderSettings {
  const raw = asRecord(value);
  const next: OAuthProviderSettings = { ...DEFAULT_OAUTH_PROVIDER_SETTINGS };
  for (const id of OAUTH_PROVIDER_IDS) {
    const definition = OAUTH_PROVIDER_DEFINITIONS[id];
    const entry = asRecord(raw[id]);
    const fallback = DEFAULT_OAUTH_PROVIDER_SETTINGS[id];
    const tenant = definition.tenantRequired
      ? (normalizeMicrosoftTenant(entry.tenant) || fallback.tenant)
      : "";
    next[id] = {
      enabled: entry.enabled === true,
      clientId: readString(entry.clientId, fallback.clientId, CLIENT_ID_MAX).trim(),
      clientSecret: readString(entry.clientSecret, fallback.clientSecret, CLIENT_SECRET_MAX),
      tenant,
    };
  }
  return next;
}

/** Validate a fully-merged settings document (defaults applied, secrets resolved). */
export function validateOAuthProviderSettings(settings: OAuthProviderSettings): string[] {
  const errors: string[] = [];
  for (const id of OAUTH_PROVIDER_IDS) {
    const definition = OAUTH_PROVIDER_DEFINITIONS[id];
    const config = settings[id];
    if (config.enabled) {
      if (!config.clientId.trim()) errors.push(`${definition.label} is enabled but has no Client ID.`);
      if (!config.clientSecret.trim()) errors.push(`${definition.label} is enabled but has no Client Secret.`);
    }
    if (config.clientId.length > CLIENT_ID_MAX) errors.push(`${definition.label} Client ID is too long.`);
    if (config.clientSecret.length > CLIENT_SECRET_MAX) errors.push(`${definition.label} Client Secret is too long.`);
    if (definition.tenantRequired && config.tenant && !normalizeMicrosoftTenant(config.tenant)) {
      errors.push(`${definition.label} tenant/authority contains unsupported characters.`);
    }
    if (definition.tenantRequired && config.tenant.length > TENANT_MAX) errors.push(`${definition.label} tenant/authority is too long.`);
  }
  return errors;
}

export function isOAuthProviderUsable(id: OAuthProviderId, config: OAuthProviderConfig): boolean {
  return config.enabled && Boolean(config.clientId.trim()) && Boolean(config.clientSecret.trim());
}

/** Mark the last 4 characters of a secret so an administrator can confirm what is stored. */
export function maskOAuthClientSecret(secret: string): string {
  const value = String(secret || "");
  if (!value) return "";
  return "••••••" + value.slice(-4);
}

export function buildAdminOAuthSettingsView(settings: OAuthProviderSettings): AdminOAuthSettingsView {
  return {
    storageKey: OAUTH_PROVIDERS_STORAGE_KEY,
    providers: OAUTH_PROVIDER_IDS.map((id) => {
      const definition = OAUTH_PROVIDER_DEFINITIONS[id];
      const config = settings[id];
      return {
        id,
        label: definition.label,
        description: definition.description,
        enabled: config.enabled,
        clientId: config.clientId,
        clientSecretConfigured: Boolean(config.clientSecret.trim()),
        clientSecretHint: maskOAuthClientSecret(config.clientSecret),
        tenant: config.tenant,
        tenantRequired: definition.tenantRequired,
        setupDocumentationUrl: definition.setupDocumentationUrl,
        usable: isOAuthProviderUsable(id, config),
      };
    }),
  };
}
