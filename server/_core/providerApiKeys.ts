/**
 * Server-side provider API keys managed from the administrator integration page.
 * Values are encrypted in app_settings, audited with the change, and are never
 * returned to a browser. Environment variables remain supported as fallbacks.
 */

import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../db";
import { appSettings, v5AuditEvents } from "../../drizzle/schema";
import { derivePlatformEncryptionKey } from "./platformSecret";

export const PROVIDER_API_KEY_SPECS = [
  {
    id: "ai-llm",
    providerId: "ai-llm",
    label: "AI assistant (LLM)",
    envKey: "AI_API_KEY",
    settingKey: "platform.api-key.ai-llm",
    baseUrlEnvKey: "AI_API_BASE_URL",
    help: "Bearer key for the OpenAI-compatible AI endpoint. Keep AI_API_BASE_URL configured on the server.",
    docsUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "image-api",
    providerId: "image-api",
    label: "Image generation API",
    envKey: "IMAGE_API_KEY",
    settingKey: "platform.api-key.image-api",
    baseUrlEnvKey: "IMAGE_API_BASE_URL",
    help: "Bearer key for the configured OpenAI-compatible image endpoint. Keep IMAGE_API_BASE_URL configured on the server.",
    docsUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "transcription-api",
    providerId: "transcription-api",
    label: "Transcription API",
    envKey: "TRANSCRIPTION_API_KEY",
    settingKey: "platform.api-key.transcription-api",
    baseUrlEnvKey: "TRANSCRIPTION_API_BASE_URL",
    help: "Bearer key for the configured Whisper-compatible transcription endpoint. Keep TRANSCRIPTION_API_BASE_URL configured on the server.",
    docsUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "google-maps",
    providerId: "google-maps",
    label: "Google Maps",
    envKey: "GOOGLE_MAPS_SERVER_KEY",
    settingKey: "platform.api-key.google-maps",
    help: "Server-restricted Google Maps key with only the APIs and domains/IPs this deployment needs enabled.",
    docsUrl: "https://console.cloud.google.com/google/maps-apis/credentials",
  },
] as const;

export type ProviderApiKeyId = (typeof PROVIDER_API_KEY_SPECS)[number]["id"];
export type ProviderApiKeySource = "saved" | "environment" | "missing";

export type AdminProviderApiKey = {
  id: ProviderApiKeyId;
  providerId: string;
  label: string;
  envKey: string;
  baseUrlEnvKey?: string;
  help: string;
  docsUrl: string;
  configured: boolean;
  source: ProviderApiKeySource;
  hint: string;
  updatedAt: string | null;
};

function requireSpec(id: string) {
  const spec = PROVIDER_API_KEY_SPECS.find((entry) => entry.id === id);
  if (!spec) throw new Error("Unknown provider API key.");
  return spec;
}

function encryptionKey(): Buffer {
  // Same salt as before; only the arbitrary 16-character gate is gone so a
  // short-but-present session secret can still save a key (see platformSecret).
  return derivePlatformEncryptionKey("arbitrade-provider-api-keys-v1");
}

function encrypt(value: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64url")}:${cipher.getAuthTag().toString("base64url")}:${encrypted.toString("base64url")}`;
}

function decrypt(value: string): string {
  if (!value.startsWith("v1:")) return value;
  const [, ivText, tagText, encryptedText] = value.split(":");
  if (!ivText || !tagText || !encryptedText) throw new Error("Saved API key is malformed.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(encryptedText, "base64url")), decipher.final()]).toString("utf8");
}

async function readSaved(spec: (typeof PROVIDER_API_KEY_SPECS)[number]): Promise<{ value: string; updatedAt: string | null } | null> {
  try {
    const db = await getDb();
    if (!db) return null;
    const row = (await db.select({ settingValue: appSettings.settingValue, updatedAt: appSettings.updatedAt })
      .from(appSettings)
      .where(eq(appSettings.settingKey, spec.settingKey))
      .limit(1))[0];
    if (!row?.settingValue) return null;
    const value = decrypt(row.settingValue).trim();
    return value ? { value, updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null } : null;
  } catch {
    return null;
  }
}

/** Resolve the key at request time so administrator rotations take effect immediately. */
export async function resolveProviderApiKey(id: string): Promise<string | null> {
  const spec = PROVIDER_API_KEY_SPECS.find((entry) => entry.id === id);
  if (!spec) return null;
  const saved = await readSaved(spec);
  if (saved) return saved.value;
  return process.env[spec.envKey]?.trim() || null;
}

function mask(value: string): string {
  return value.length <= 4 ? "••••" : `${"•".repeat(Math.min(12, Math.max(4, value.length - 4)))}${value.slice(-4)}`;
}

async function toAdminRow(spec: (typeof PROVIDER_API_KEY_SPECS)[number]): Promise<AdminProviderApiKey> {
  const saved = await readSaved(spec);
  const envValue = process.env[spec.envKey]?.trim() || null;
  const value = saved?.value ?? envValue;
  const source: ProviderApiKeySource = saved ? "saved" : envValue ? "environment" : "missing";
  return {
    id: spec.id,
    providerId: spec.providerId,
    label: spec.label,
    envKey: spec.envKey,
    ...("baseUrlEnvKey" in spec ? { baseUrlEnvKey: spec.baseUrlEnvKey } : {}),
    help: spec.help,
    docsUrl: spec.docsUrl,
    configured: Boolean(value),
    source,
    hint: value ? mask(value) : "",
    updatedAt: saved?.updatedAt ?? null,
  };
}

export async function listProviderApiKeysForAdmin(): Promise<{ credentials: AdminProviderApiKey[]; total: number }> {
  const credentials = await Promise.all(PROVIDER_API_KEY_SPECS.map(toAdminRow));
  return { credentials, total: credentials.length };
}

function validateReason(reason: string): string {
  const value = String(reason ?? "").trim();
  if (value.length < 3 || value.length > 500) throw new Error("Provide a reason of 3–500 characters.");
  return value;
}

export async function saveProviderApiKey(
  adminId: number,
  input: { id: string; value: string; reason: string },
): Promise<AdminProviderApiKey> {
  const spec = requireSpec(input.id);
  const value = String(input.value ?? "").trim();
  if (value.length < 8 || value.length > 512) throw new Error("Enter the full API key (8–512 characters).");
  const reason = validateReason(input.reason);
  const db = await getDb();
  if (!db) throw new Error("Database is not available; the API key was not saved.");
  const encrypted = encrypt(value);
  await db.transaction(async (tx) => {
    await tx.insert(appSettings).values({ settingKey: spec.settingKey, settingValue: encrypted, updatedBy: adminId })
      .onDuplicateKeyUpdate({ set: { settingValue: encrypted, updatedBy: adminId, updatedAt: new Date() } });
    await tx.insert(v5AuditEvents).values({
      actorUserId: adminId,
      action: "provider_api_key_saved",
      entityType: "provider_api_key",
      entityId: spec.id,
      reason,
      reference: `provider-api-key:${spec.id}`,
      metadataJson: JSON.stringify({ providerId: spec.providerId, hint: mask(value) }),
    });
  });
  return toAdminRow(spec);
}

export async function clearProviderApiKey(
  adminId: number,
  input: { id: string; reason: string },
): Promise<AdminProviderApiKey> {
  const spec = requireSpec(input.id);
  const reason = validateReason(input.reason);
  const db = await getDb();
  if (!db) throw new Error("Database is not available; the API key was not removed.");
  await db.transaction(async (tx) => {
    await tx.insert(appSettings).values({ settingKey: spec.settingKey, settingValue: "", updatedBy: adminId })
      .onDuplicateKeyUpdate({ set: { settingValue: "", updatedBy: adminId, updatedAt: new Date() } });
    await tx.insert(v5AuditEvents).values({
      actorUserId: adminId,
      action: "provider_api_key_cleared",
      entityType: "provider_api_key",
      entityId: spec.id,
      reason,
      reference: `provider-api-key:${spec.id}`,
      metadataJson: JSON.stringify({ providerId: spec.providerId }),
    });
  });
  return toAdminRow(spec);
}
