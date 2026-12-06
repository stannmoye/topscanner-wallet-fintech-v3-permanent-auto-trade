import crypto from "node:crypto";
import { sql } from "drizzle-orm";
import { getAppSetting, getDb, setAppSetting } from "./db";
import { derivePlatformEncryptionKey } from "./_core/platformSecret";
import { normalizeWhatsAppNumber } from "../shared/communication";

/**
 * WhatsApp Business Cloud API configuration. The access token is the only
 * secret: it is encrypted at rest and never returned to the browser. Everything
 * else (phone-number id, business-account id, API version) is non-secret
 * routing metadata that the administrator must be able to read back.
 */
export type WhatsAppConfig = {
  enabled: boolean;
  phoneNumberId: string;
  businessAccountId: string;
  apiVersion: string;
  accessToken: string;
  defaultCountryCode: string;
  senderDisplayName: string;
};

export type WhatsAppRecipient = {
  userId: number;
  name: string;
  email: string;
  telephone: string;
  whatsapp: string;
};

const baseConfig = (): WhatsAppConfig => ({
  enabled: false,
  phoneNumberId: "",
  businessAccountId: "",
  apiVersion: "v21.0",
  accessToken: "",
  defaultCountryCode: "",
  senderDisplayName: "Arbitrade Support",
});

function configEncryptionKey() {
  return derivePlatformEncryptionKey("arbitrade-whatsapp-config-v1");
}

function encryptSecret(value: string) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", configEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `v1:${iv.toString("base64url")}:${cipher.getAuthTag().toString("base64url")}:${encrypted.toString("base64url")}`;
}

function decryptSecret(value: string) {
  if (!value.startsWith("v1:")) return value;
  const [, ivText, tagText, encryptedText] = value.split(":");
  if (!ivText || !tagText || !encryptedText) throw new Error("Saved WhatsApp credential is malformed.");
  const decipher = crypto.createDecipheriv("aes-256-gcm", configEncryptionKey(), Buffer.from(ivText, "base64url"));
  decipher.setAuthTag(Buffer.from(tagText, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(encryptedText, "base64url")), decipher.final()]).toString("utf8");
}

function readTrimmed(value: unknown, maxLength: number, fallback = ""): string {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : fallback;
}

function isValidApiVersion(value: string) {
  return /^v\d{1,2}\.\d{1,2}$/.test(value);
}

function isValidPhoneNumberId(value: string) {
  return /^\d{5,32}$/.test(value);
}

export async function getWhatsAppConfig(): Promise<WhatsAppConfig> {
  const raw = await getAppSetting("whatsapp.settings", "{}");
  let parsed: Partial<WhatsAppConfig> & { accessTokenCipher?: string } = {};
  try {
    parsed = JSON.parse(raw || "{}");
  } catch {
    parsed = {};
  }
  let accessToken = "";
  if (parsed.accessTokenCipher) {
    try {
      accessToken = decryptSecret(String(parsed.accessTokenCipher));
    } catch {
      accessToken = "";
    }
  }
  return {
    ...baseConfig(),
    enabled: parsed.enabled === true,
    phoneNumberId: readTrimmed(parsed.phoneNumberId, 32),
    businessAccountId: readTrimmed(parsed.businessAccountId, 32),
    apiVersion: isValidApiVersion(readTrimmed(parsed.apiVersion, 12)) ? readTrimmed(parsed.apiVersion, 12) : "v21.0",
    defaultCountryCode: readTrimmed(parsed.defaultCountryCode, 8),
    senderDisplayName: readTrimmed(parsed.senderDisplayName, 120) || "Arbitrade Support",
    accessToken,
  };
}

export function isWhatsAppReady(config: WhatsAppConfig) {
  return Boolean(config.enabled && isValidPhoneNumberId(config.phoneNumberId) && isValidApiVersion(config.apiVersion) && config.accessToken);
}

export async function isWhatsAppConfigured() {
  try {
    return isWhatsAppReady(await getWhatsAppConfig());
  } catch {
    return false;
  }
}

export async function publicWhatsAppConfig() {
  const config = await getWhatsAppConfig();
  return {
    enabled: config.enabled,
    phoneNumberId: config.phoneNumberId,
    businessAccountId: config.businessAccountId,
    apiVersion: config.apiVersion,
    defaultCountryCode: config.defaultCountryCode,
    senderDisplayName: config.senderDisplayName,
    hasAccessToken: Boolean(config.accessToken),
    ready: isWhatsAppReady(config),
  };
}

export function validateWhatsAppConfigInput(input: Partial<WhatsAppConfig> & { hasAccessToken?: boolean }): string[] {
  const errors: string[] = [];
  if (input.enabled) {
    if (!isValidPhoneNumberId(readTrimmed(input.phoneNumberId, 32))) errors.push("Enter the WhatsApp phone-number ID before enabling sending.");
    if (!isValidApiVersion(readTrimmed(input.apiVersion, 12))) errors.push("Enter a valid Graph API version such as v21.0.");
    if (!input.accessToken && !input.hasAccessToken) errors.push("Enter the WhatsApp Cloud API access token before enabling sending.");
  }
  if (input.defaultCountryCode && !normalizeWhatsAppNumber(input.defaultCountryCode)) errors.push("Enter a valid default country calling code (for example 234).");
  return errors;
}

export async function saveWhatsAppConfig(
  input: Partial<WhatsAppConfig> & { clearAccessToken?: boolean },
  updatedBy?: number,
) {
  const current = await getWhatsAppConfig();
  const { clearAccessToken = false, ...incoming } = input;
  // A blank token means "keep the saved token" unless the administrator asks to clear it.
  const accessToken = typeof incoming.accessToken === "string" && incoming.accessToken.length > 0
    ? incoming.accessToken
    : clearAccessToken
      ? ""
      : current.accessToken;
  const next: WhatsAppConfig = {
    enabled: incoming.enabled === true,
    phoneNumberId: readTrimmed(incoming.phoneNumberId, 32),
    businessAccountId: readTrimmed(incoming.businessAccountId, 32),
    apiVersion: isValidApiVersion(readTrimmed(incoming.apiVersion, 12)) ? readTrimmed(incoming.apiVersion, 12) : "v21.0",
    defaultCountryCode: readTrimmed(incoming.defaultCountryCode, 8),
    senderDisplayName: readTrimmed(incoming.senderDisplayName, 120) || "Arbitrade Support",
    accessToken,
  };
  const errors = validateWhatsAppConfigInput({ ...next, hasAccessToken: Boolean(next.accessToken) });
  if (errors.length) throw new Error(errors[0]);
  const { accessToken: _secret, ...safe } = next;
  await setAppSetting(
    "whatsapp.settings",
    JSON.stringify({ ...safe, accessTokenCipher: accessToken ? encryptSecret(accessToken) : "" }),
    updatedBy,
  );
  return publicWhatsAppConfig();
}

function normalizeRecipientPhone(raw: string, defaultCountryCode: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const direct = normalizeWhatsAppNumber(trimmed);
  if (direct) return direct;
  const countryCode = normalizeWhatsAppNumber(defaultCountryCode);
  if (!countryCode) return "";
  const digits = trimmed.replace(/\D/g, "").replace(/^0+/, "");
  return normalizeWhatsAppNumber(countryCode + digits);
}

export async function listWhatsAppRecipients(): Promise<WhatsAppRecipient[]> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.execute(sql`
    SELECT u.id AS userId, u.name, u.email, cpd.telephone
    FROM users u
    LEFT JOIN customer_personal_details cpd ON cpd.userId = u.id
    WHERE u.role = 'user'
    ORDER BY u.name ASC, u.email ASC
  `);
  const rows = ((result as any)[0] || []) as any[];
  const config = await getWhatsAppConfig();
  return rows.map((row) => ({
    userId: Number(row.userId),
    name: String(row.name || ""),
    email: String(row.email || ""),
    telephone: String(row.telephone || ""),
    whatsapp: normalizeRecipientPhone(String(row.telephone || ""), config.defaultCountryCode),
  }));
}

async function sendWhatsAppText(config: WhatsAppConfig, to: string, body: string) {
  const url = `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to,
        type: "text",
        text: { preview_url: false, body: body.slice(0, 4096) },
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    throw new Error(error instanceof Error ? `WhatsApp API request failed: ${error.message}` : "WhatsApp API request failed.");
  }
  const payload = (await response.json().catch(() => null)) as any;
  if (!response.ok) {
    throw new Error(payload?.error?.message || `WhatsApp API request failed with status ${response.status}.`);
  }
  return { messageId: String(payload?.messages?.[0]?.id || "") };
}

export async function sendWhatsAppTest(to: string) {
  const config = await getWhatsAppConfig();
  if (!isWhatsAppReady(config)) throw new Error("Configure and enable the WhatsApp Business API before sending a test.");
  const phone = normalizeRecipientPhone(to, config.defaultCountryCode);
  if (!phone) throw new Error("Enter a valid international WhatsApp number for the test.");
  await sendWhatsAppText(config, phone, "This is an Arbitrade WhatsApp configuration test. Message delivery is working.");
  return { sent: true };
}

/**
 * Send one composed WhatsApp text message to a single customer or to every
 * customer that has a usable number on file. Each delivery is attempted
 * independently so one bad number cannot block the rest, and the per-recipient
 * outcome is reported back for the administrator.
 */
export async function sendWhatsAppBroadcast(input: { audience: "all" | "selected"; userIds?: number[]; body: string }) {
  const body = String(input.body || "").trim();
  if (!body) throw new Error("Enter a WhatsApp message before sending.");
  const config = await getWhatsAppConfig();
  if (!isWhatsAppReady(config)) throw new Error("Configure and enable the WhatsApp Business API before sending.");
  const recipients = await listWhatsAppRecipients();
  const eligible = recipients.filter((recipient) => recipient.whatsapp);
  const targetIds = new Set((input.userIds || []).map((id) => Number(id)));
  const targets = input.audience === "all" ? eligible : eligible.filter((recipient) => targetIds.has(recipient.userId));
  if (!targets.length) {
    throw new Error(input.audience === "all" ? "No customer has a valid WhatsApp number on file yet." : "The selected customer has no valid WhatsApp number on file.");
  }
  let sent = 0;
  const failures: Array<{ userId: number; error: string }> = [];
  for (const recipient of targets) {
    try {
      await sendWhatsAppText(config, recipient.whatsapp, body);
      sent++;
    } catch (error) {
      failures.push({ userId: recipient.userId, error: error instanceof Error ? error.message : "Delivery failed" });
    }
  }
  return { sent, failed: failures.length, total: targets.length, failures: failures.slice(0, 20) };
}
