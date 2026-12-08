import { z } from "zod";
import { getAppSetting, getDb, setAppSetting } from "../db";
import { v5AuditEvents } from "../../drizzle/schema";
import {
  OAUTH_PROVIDER_IDS,
  OAUTH_PROVIDER_DEFINITIONS,
  OAUTH_PROVIDERS_STORAGE_KEY,
  DEFAULT_OAUTH_PROVIDER_SETTINGS,
  buildAdminOAuthSettingsView,
  normalizeOAuthProviderSettings,
  validateOAuthProviderSettings,
  type AdminOAuthSettingsView,
  type OAuthProviderId,
  type OAuthProviderSettings,
} from "../../shared/oauth-providers";

// The provider ids are pinned here rather than spread from the shared tuple so
// the zod schema keeps a precise literal union type.
const providerIdEnum = z.enum(["google", "microsoft"]);

/**
 * A single provider entry as submitted by the admin console. `clientSecret` is
 * write-only: an empty string means "keep the already-stored secret", so an
 * administrator can edit the other fields without re-entering the secret.
 */
export const oauthProviderEntryInput = z.object({
  id: providerIdEnum,
  enabled: z.boolean(),
  clientId: z.string().trim().max(400),
  clientSecret: z.string().max(2000),
  tenant: z.string().trim().max(120),
});

export const oauthProviderSettingsInput = z.object({
  providers: z.array(oauthProviderEntryInput).min(1).max(OAUTH_PROVIDER_IDS.length),
  reason: z.string().trim().max(500).optional(),
});

export type OAuthProviderSettingsInput = z.infer<typeof oauthProviderSettingsInput>;

/** Read the persisted settings document, normalised against defaults. */
export async function getStoredOAuthProviderSettings(): Promise<OAuthProviderSettings> {
  const raw = await getAppSetting(OAUTH_PROVIDERS_STORAGE_KEY);
  if (!raw) return normalizeOAuthProviderSettings(DEFAULT_OAUTH_PROVIDER_SETTINGS);
  try {
    return normalizeOAuthProviderSettings(JSON.parse(raw));
  } catch {
    // A malformed row must not break the admin workspace; the next save replaces
    // this single JSON document after the administrator reviews it.
    return normalizeOAuthProviderSettings(DEFAULT_OAUTH_PROVIDER_SETTINGS);
  }
}

/** Secret-free projection for the admin console. */
export async function getAdminOAuthProviderSettings(): Promise<AdminOAuthSettingsView> {
  return buildAdminOAuthSettingsView(await getStoredOAuthProviderSettings());
}

/** Cheap pre-validation of the submitted shape before secrets are merged in. */
export function validateOAuthProviderSettingsInput(value: unknown): string[] {
  const parsed = oauthProviderSettingsInput.safeParse(value);
  if (!parsed.success) return parsed.error.issues.map((issue) => issue.message);
  const errors: string[] = [];
  const seen = new Set<OAuthProviderId>();
  for (const entry of parsed.data.providers) {
    if (seen.has(entry.id)) errors.push("Each sign-in provider may only be configured once.");
    seen.add(entry.id);
    if (entry.enabled && !entry.clientId.trim()) {
      errors.push(`${OAUTH_PROVIDER_DEFINITIONS[entry.id].label} is enabled but has no Client ID.`);
    }
  }
  return Array.from(new Set(errors));
}

async function recordOAuthSettingsAudit(
  updatedBy: number,
  settings: OAuthProviderSettings,
  reason?: string,
): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    const summary = OAUTH_PROVIDER_IDS.map((id) => ({
      id,
      enabled: settings[id].enabled,
      clientIdConfigured: Boolean(settings[id].clientId.trim()),
      secretConfigured: Boolean(settings[id].clientSecret.trim()),
    }));
    await db.insert(v5AuditEvents).values({
      actorUserId: updatedBy,
      action: "oauth_providers_updated",
      entityType: "oauth_providers",
      entityId: "settings",
      reason: (reason && reason.trim()) || "Administrator updated social sign-in provider configuration",
      reference: `oauth-providers:${new Date().toISOString()}`,
      metadataJson: JSON.stringify({ providers: summary }),
    });
  } catch (error) {
    // The settings are already persisted; an audit-write hiccup must not fail the
    // administrator's save. Surface it in the server log for follow-up.
    console.warn("oauth provider settings audit write failed", error);
  }
}

/**
 * Merge a submitted document over the stored one (keeping unchanged secrets),
 * validate the result, persist it and record an audit entry.
 */
export async function saveAdminOAuthProviderSettings(
  updatedBy: number,
  value: unknown,
): Promise<AdminOAuthSettingsView> {
  const parsed = oauthProviderSettingsInput.parse(value);
  const inputErrors = validateOAuthProviderSettingsInput(parsed);
  if (inputErrors.length) throw new Error(inputErrors[0]);

  const current = await getStoredOAuthProviderSettings();
  const merged: OAuthProviderSettings = {
    google: { ...current.google },
    microsoft: { ...current.microsoft },
  };
  for (const entry of parsed.providers) {
    const existing = current[entry.id];
    merged[entry.id] = {
      enabled: entry.enabled,
      clientId: entry.clientId,
      // Blank secret → keep whatever is already stored.
      clientSecret: entry.clientSecret.trim() ? entry.clientSecret : existing.clientSecret,
      tenant: entry.tenant,
    };
  }

  const normalized = normalizeOAuthProviderSettings(merged);
  const errors = validateOAuthProviderSettings(normalized);
  if (errors.length) throw new Error(errors[0]);

  await setAppSetting(OAUTH_PROVIDERS_STORAGE_KEY, JSON.stringify(normalized), updatedBy);
  await recordOAuthSettingsAudit(updatedBy, normalized, parsed.reason);
  return buildAdminOAuthSettingsView(normalized);
}
