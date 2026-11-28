/**
 * Tender Bid — administrator-managed API credentials.
 *
 * A few tender adapters call a provider that authenticates the request with a
 * per-account key (SAM.gov, ChileCompra, data.go.kr/KONEPS). Historically the
 * only way to supply those keys was an environment variable read at boot, which
 * meant an operator had to redeploy the whole application to add or rotate a
 * key. This module lets an administrator paste a key in the admin portal, has it
 * validated, encrypts it at rest and stores it in `app_settings`; the adapters
 * then read it on the next request, so a saved key takes effect immediately with
 * no redeploy. An environment variable still works as a fallback for operators
 * who prefer to keep the key out of the database.
 *
 * The secret is never returned to the browser: the admin listing exposes only a
 * configured flag, the source (saved vs environment) and a masked hint, exactly
 * like the SMTP credential flow in `server/emailAdmin.ts`.
 */

import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { getDb } from "../../db";
import { appSettings, v5AuditEvents } from "../../../drizzle/schema";
import { derivePlatformEncryptionKey } from "../../_core/platformSecret";
import { resolveTenderAdapter } from "./registry";

export const TENDER_CREDENTIAL_SECRET_MIN_LENGTH = 8;
export const TENDER_CREDENTIAL_SECRET_MAX_LENGTH = 512;
export const TENDER_CREDENTIAL_REASON_MIN_LENGTH = 3;
export const TENDER_CREDENTIAL_REASON_MAX_LENGTH = 500;

export type TenderApiCredentialSpec = {
  /** Stable credential id used by the admin API and stored in the setting key. */
  id: string;
  /** Provider name shown in the admin portal. */
  label: string;
  /** Adapter key in `registry.ts` the credential unlocks. */
  adapter: string;
  /** `app_settings` key the encrypted value is stored under. */
  settingKey: string;
  /** Environment variables that still work as a fallback, in priority order. */
  envKeys: string[];
  /** Where the administrator obtains the key. */
  help: string;
  /** Provider documentation for the key. */
  docsUrl: string;
  /** Input placeholder describing the value to paste. */
  placeholder: string;
};

/**
 * Every tender provider that authenticates with a saved key. The catalogue is
 * code-owned so the admin form, the runtime resolver and the API-health view all
 * stay in step; a new keyed provider is added here once.
 */
export const TENDER_API_CREDENTIALS: readonly TenderApiCredentialSpec[] = [
  {
    id: "sam-gov",
    label: "SAM.gov (United States)",
    adapter: "sam_gov",
    settingKey: "tender.credential.sam-gov",
    envKeys: ["SAM_GOV_API_KEY"],
    help: "Request a free API key from your SAM.gov account under Account Details → API Key.",
    docsUrl: "https://open.gsa.gov/api/opportunities-api/",
    placeholder: "Paste the SAM.gov API key",
  },
  {
    id: "chilecompra",
    label: "ChileCompra / Mercado Público (Chile)",
    adapter: "mercado_publico",
    settingKey: "tender.credential.chilecompra",
    envKeys: ["CHILECOMPRA_TICKET"],
    help: "Generate a ticket in the ChileCompra developer portal (api.mercadopublico.cl) and paste it here.",
    docsUrl: "https://api.mercadopublico.cl/modules/portal_developers.aspx",
    placeholder: "Paste the ChileCompra ticket",
  },
  {
    id: "korea-koneps",
    label: "KONEPS / data.go.kr (South Korea)",
    adapter: "koneps",
    settingKey: "tender.credential.korea-koneps",
    envKeys: ["KOREA_KONEPS_API_KEY", "DATA_GO_KR_SERVICE_KEY"],
    help: "Apply for the 나라장터 (KONEPS) bidding-notice API on data.go.kr and paste the issued service key.",
    docsUrl: "https://www.data.go.kr/",
    placeholder: "Paste the data.go.kr service key",
  },
  {
    id: "kazakhstan-goszakup",
    label: "Goszakup / goszakup.gov.kz (Kazakhstan)",
    adapter: "goszakup",
    settingKey: "tender.credential.kazakhstan-goszakup",
    envKeys: ["GOSZAKUP_API_TOKEN", "KAZAKHSTAN_GOSZAKUP_API_KEY"],
    help: "The goszakup.gov.kz unified services (OWS) feed needs a bearer token issued by the Ministry of Finance of Kazakhstan; request access via the developer page and paste the token here.",
    docsUrl: "https://ows.goszakup.gov.kz/help/",
    placeholder: "Paste the Goszakup API token",
  },
];

export type AdminTenderApiCredential = {
  id: string;
  label: string;
  adapter: string;
  help: string;
  docsUrl: string;
  placeholder: string;
  /** Human-readable names of the environment fallbacks, e.g. SAM_GOV_API_KEY. */
  envKeys: string[];
  configured: boolean;
  /** Where the effective key comes from. */
  source: "saved" | "environment" | "missing";
  /** Masked tail of the effective key, never the key itself. */
  hint: string;
  updatedAt: string | null;
};

export type TenderApiCredentialTestResult = {
  ok: boolean;
  provider: string;
  itemCount: number;
  latencyMs: number;
  message: string;
};

export function getTenderApiCredentialSpec(id: string): TenderApiCredentialSpec | null {
  const wanted = String(id ?? "").trim();
  return TENDER_API_CREDENTIALS.find((spec) => spec.id === wanted) ?? null;
}

function requireSpec(id: string): TenderApiCredentialSpec {
  const spec = getTenderApiCredentialSpec(id);
  if (!spec) throw new Error("Unknown API credential.");
  return spec;
}

function credentialEncryptionKey(): Buffer {
  // Same derivation (and salt) as before, so values saved with a longer secret
  // stay readable; the only change is that a short-but-present secret is now
  // accepted, matching the session signer instead of failing the save.
  return derivePlatformEncryptionKey("arbitrade-tender-credentials-v1");
}

function encryptSecret(value: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", credentialEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64url")}:${cipher.getAuthTag().toString("base64url")}:${encrypted.toString("base64url")}`;
}

function decryptSecret(value: string): string {
  if (!value.startsWith("v1:")) return value; // tolerate a legacy plaintext value until it is next saved
  const [, ivText, tagText, encryptedText] = value.split(":");
  if (!ivText || !tagText || !encryptedText) throw new Error("Saved API key is malformed.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", credentialEncryptionKey(), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(encryptedText, "base64url")), decipher.final()]).toString("utf8");
}

/**
 * The decrypted key the administrator saved, or null when none is saved or the
 * stored value cannot be read (a missing/rotated encryption secret degrades to
 * the environment fallback rather than failing the fetch).
 */
export async function readSavedTenderApiKey(spec: TenderApiCredentialSpec): Promise<string | null> {
  let raw = "";
  try {
    const db = await getDb();
    if (!db) return null;
    const row = (await db.select({ settingValue: appSettings.settingValue })
      .from(appSettings)
      .where(eq(appSettings.settingKey, spec.settingKey))
      .limit(1))[0];
    raw = row?.settingValue ?? "";
  } catch {
    return null;
  }
  if (!raw.trim()) return null;
  try {
    const value = decryptSecret(raw).trim();
    return value || null;
  } catch {
    return null;
  }
}

/**
 * The effective key for a credential: the administrator-saved value wins,
 * otherwise the first populated environment variable. This is what the adapters
 * call, so a saved key takes effect on the very next request.
 */
export async function resolveTenderCredentialValue(id: string): Promise<string | null> {
  const spec = getTenderApiCredentialSpec(id);
  if (!spec) return null;
  const saved = await readSavedTenderApiKey(spec);
  if (saved) return saved;
  for (const key of spec.envKeys) {
    const value = process.env[key]?.trim();
    if (value) return value;
  }
  return null;
}

function maskHint(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 4) return "••••";
  return `${"•".repeat(Math.max(4, Math.min(12, trimmed.length - 4)))}${trimmed.slice(-4)}`;
}

async function toAdminCredential(spec: TenderApiCredentialSpec): Promise<AdminTenderApiCredential> {
  const saved = await readSavedTenderApiKey(spec);
  let updatedAt: string | null = null;
  const envValue = spec.envKeys.map((key) => process.env[key]?.trim()).find((value) => Boolean(value)) ?? null;
  if (saved) {
    try {
      const db = await getDb();
      if (db) {
        const row = (await db.select().from(appSettings).where(eq(appSettings.settingKey, spec.settingKey)).limit(1))[0];
        updatedAt = row?.updatedAt ? new Date(row.updatedAt).toISOString() : null;
      }
    } catch {
      updatedAt = null;
    }
  }
  const source: AdminTenderApiCredential["source"] = saved ? "saved" : envValue ? "environment" : "missing";
  const effective = saved ?? envValue;
  return {
    id: spec.id,
    label: spec.label,
    adapter: spec.adapter,
    help: spec.help,
    docsUrl: spec.docsUrl,
    placeholder: spec.placeholder,
    envKeys: [...spec.envKeys],
    configured: Boolean(effective),
    source,
    hint: effective ? maskHint(effective) : "",
    updatedAt,
  };
}

/** The admin-facing credential list: never includes the key itself. */
export async function listTenderApiCredentialsForAdmin(): Promise<{
  credentials: AdminTenderApiCredential[];
  total: number;
}> {
  const credentials = await Promise.all(TENDER_API_CREDENTIALS.map((spec) => toAdminCredential(spec)));
  return { credentials, total: credentials.length };
}

function validateSecret(value: string): string {
  const trimmed = String(value ?? "").trim();
  if (trimmed.length < TENDER_CREDENTIAL_SECRET_MIN_LENGTH || trimmed.length > TENDER_CREDENTIAL_SECRET_MAX_LENGTH) {
    throw new Error(`Enter the full API key (${TENDER_CREDENTIAL_SECRET_MIN_LENGTH}–${TENDER_CREDENTIAL_SECRET_MAX_LENGTH} characters).`);
  }
  return trimmed;
}

function validateReason(reason: string): string {
  const trimmed = String(reason ?? "").trim();
  if (trimmed.length < TENDER_CREDENTIAL_REASON_MIN_LENGTH || trimmed.length > TENDER_CREDENTIAL_REASON_MAX_LENGTH) {
    throw new Error(`Provide a reason of ${TENDER_CREDENTIAL_REASON_MIN_LENGTH}–${TENDER_CREDENTIAL_REASON_MAX_LENGTH} characters.`);
  }
  return trimmed;
}

async function persistCredentialAndAudit(
  adminId: number,
  spec: TenderApiCredentialSpec,
  storedValue: string,
  action: "tender_api_credential_saved" | "tender_api_credential_cleared",
  reason: string,
  metadata: Record<string, string>,
): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available; the API key was not saved.");
  await db.transaction(async (tx) => {
    await tx.insert(appSettings).values({
      settingKey: spec.settingKey,
      settingValue: storedValue,
      updatedBy: adminId,
    }).onDuplicateKeyUpdate({
      set: { settingValue: storedValue, updatedBy: adminId, updatedAt: new Date() },
    });
    await tx.insert(v5AuditEvents).values({
      actorUserId: adminId,
      action,
      entityType: "tender_api_credential",
      entityId: spec.id,
      reason,
      reference: `tender-credential:${spec.id}`,
      metadataJson: JSON.stringify({ adapter: spec.adapter, ...metadata }),
    });
  });
}

/**
 * Save (or replace) the key for one credential. The value is encrypted before it
 * touches the database and the change is committed with its shared audit event.
 */
export async function saveTenderApiCredential(
  adminId: number,
  input: { id: string; value: string; reason: string },
): Promise<AdminTenderApiCredential> {
  const spec = requireSpec(input.id);
  const value = validateSecret(input.value);
  const reason = validateReason(input.reason);
  await persistCredentialAndAudit(adminId, spec, encryptSecret(value), "tender_api_credential_saved", reason, {
    hint: maskHint(value),
  });

  return toAdminCredential(spec);
}

/**
 * Remove the saved key for one credential, falling back to the environment
 * variable if one is set. Audited like a save.
 */
export async function clearTenderApiCredential(
  adminId: number,
  input: { id: string; reason: string },
): Promise<AdminTenderApiCredential> {
  const spec = requireSpec(input.id);
  const reason = validateReason(input.reason);
  await persistCredentialAndAudit(adminId, spec, "", "tender_api_credential_cleared", reason, {});

  return toAdminCredential(spec);
}

/** Strip the resolved key (and the common credential query params) from any message before it reaches the browser. */
function redactSecret(message: string, secret: string): string {
  let safe = message;
  if (secret) safe = safe.split(secret).join("***");
  return safe
    .replace(/([?&](?:api_key|ticket|serviceKey|ServiceKey)=)[^&\s]+/gi, "$1***")
    .slice(0, 500);
}

/**
 * Run one live request through the credential's adapter to confirm the key
 * works end to end. The real adapter is used, so a success here is exactly what
 * the ingestion worker will do; the response never contains the key.
 */
export async function testTenderApiCredential(id: string): Promise<TenderApiCredentialTestResult> {
  const spec = requireSpec(id);
  const adapter = resolveTenderAdapter(spec.adapter);
  if (!adapter) {
    return { ok: false, provider: spec.label, itemCount: 0, latencyMs: 0, message: `No adapter is registered for "${spec.adapter}".` };
  }
  const value = await resolveTenderCredentialValue(spec.id);
  if (!value) {
    return {
      ok: false,
      provider: spec.label,
      itemCount: 0,
      latencyMs: 0,
      message: `No API key is saved or set in the environment for ${spec.label}. Enter a key first.`,
    };
  }

  const startedAt = Date.now();
  try {
    const page = await adapter.provider.fetch({});
    const itemCount = Array.isArray(page.items) ? page.items.length : 0;
    const latencyMs = Date.now() - startedAt;
    return {
      ok: true,
      provider: spec.label,
      itemCount,
      latencyMs,
      message: itemCount > 0
        ? `Live request succeeded: ${itemCount} record(s) in ${latencyMs} ms.`
        : `The provider accepted the key but returned no records for the current window.`,
    };
  } catch (error) {
    const latencyMs = Date.now() - startedAt;
    const raw = error instanceof Error ? error.message : "The provider request failed.";
    return { ok: false, provider: spec.label, itemCount: 0, latencyMs, message: redactSecret(raw, value) };
  }
}
