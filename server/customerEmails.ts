import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, getAppSetting, setAppSetting } from "./db";
import { customerControls, customerEmailPreferences, users } from "../drizzle/schema";
import { enqueueEmail } from "./emailQueue";
import { isEmailDeliveryConfigured } from "./email";
import {
  CUSTOMER_EMAIL_BODY_MAX,
  CUSTOMER_EMAIL_SUBJECT_MAX,
  DEFAULT_CUSTOMER_EMAIL_SETTINGS,
  getCustomerEmailEvent,
  normalizeCustomerEmailSettings,
  renderCustomerEmailTemplate,
  validateCustomerEmailSettings,
  type CustomerEmailSettings,
} from "../shared/customer-email-events";

export const CUSTOMER_EMAIL_SETTINGS_KEY = "customer.email.events";
export const CUSTOMER_EMAIL_PLATFORM_NAME = "Arbitrade";

/** Validated input for the admin "Default Email Templates" editor. */
export const customerEmailSettingsInput = z.object({
  events: z.record(
    z.string(),
    z.object({
      enabled: z.boolean(),
      subject: z.string().max(CUSTOMER_EMAIL_SUBJECT_MAX),
      body: z.string().max(CUSTOMER_EMAIL_BODY_MAX),
    }),
  ),
});

export type CustomerEventValues = Record<string, string | number | undefined>;

export function formatCustomerEventDate(now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(now) + " UTC";
  } catch {
    return now.toISOString().slice(0, 16).replace("T", " ") + " UTC";
  }
}

export async function getAdminCustomerEmailSettings(): Promise<CustomerEmailSettings> {
  const raw = await getAppSetting(CUSTOMER_EMAIL_SETTINGS_KEY);
  if (!raw) return normalizeCustomerEmailSettings(DEFAULT_CUSTOMER_EMAIL_SETTINGS);
  try {
    return normalizeCustomerEmailSettings(JSON.parse(raw));
  } catch {
    return normalizeCustomerEmailSettings(DEFAULT_CUSTOMER_EMAIL_SETTINGS);
  }
}

export async function saveAdminCustomerEmailSettings(updatedBy: number, value: unknown): Promise<CustomerEmailSettings> {
  const settings = normalizeCustomerEmailSettings(value);
  const errors = validateCustomerEmailSettings(settings);
  if (errors.length) throw new Error(errors[0]);
  await setAppSetting(CUSTOMER_EMAIL_SETTINGS_KEY, JSON.stringify(settings), updatedBy);
  return settings;
}

export function renderCustomerEventEmail(
  settings: CustomerEmailSettings,
  eventKey: string,
  values: CustomerEventValues,
): { subject: string; body: string } | null {
  const template = settings.events[eventKey];
  if (!template?.enabled) return null;
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null) normalized[key] = String(value);
  }
  normalized.platformName = normalized.platformName || CUSTOMER_EMAIL_PLATFORM_NAME;
  normalized.date = normalized.date || formatCustomerEventDate();
  return {
    subject: renderCustomerEmailTemplate(template.subject, normalized).trim() || `${CUSTOMER_EMAIL_PLATFORM_NAME} account update`,
    body: renderCustomerEmailTemplate(template.body, normalized).trim(),
  };
}

/**
 * Resolve the recipient for an automatic customer email. Returns null when the
 * account is missing, has no valid address, is not email-verified (unless the
 * event is transactional), or has opted out of the event's preference channel.
 */
async function resolveRecipient(userId: number, preference: string, requireVerified: boolean) {
  const db = await getDb();
  if (!db) return null;
  const user = (await db.select({ id: users.id, email: users.email, name: users.name }).from(users).where(eq(users.id, userId)).limit(1))[0];
  if (!user?.email) return null;
  if (requireVerified) {
    const control = (await db.select({ emailVerified: customerControls.emailVerified }).from(customerControls).where(eq(customerControls.userId, userId)).limit(1))[0];
    if (!control?.emailVerified) return null;
  }
  if (preference !== "none") {
    const prefs = (await db.select().from(customerEmailPreferences).where(eq(customerEmailPreferences.userId, userId)).limit(1))[0];
    if (prefs && (prefs as Record<string, unknown>)[preference] === false) return null;
  }
  return user;
}

/**
 * Render and enqueue one automatic customer email for an account event.
 * Queueing is best-effort: callers should never fail a financial or account
 * operation because an email could not be queued.
 */
export async function enqueueCustomerEventEmail(
  userId: number,
  eventKey: string,
  values: CustomerEventValues,
  idempotencyKey: string,
  options: { requireVerified?: boolean } = {},
): Promise<{ queued: boolean; reason?: string }> {
  try {
    if (!(await isEmailDeliveryConfigured())) return { queued: false, reason: "email_not_configured" };
    const definition = getCustomerEmailEvent(eventKey);
    if (!definition) return { queued: false, reason: "unknown_event" };
    const requireVerified = options.requireVerified ?? !definition.transactional;
    const recipient = await resolveRecipient(userId, definition.preference, requireVerified);
    if (!recipient?.email) return { queued: false, reason: "recipient_unverified_or_opted_out" };
    const settings = await getAdminCustomerEmailSettings();
    const rendered = renderCustomerEventEmail(settings, eventKey, {
      customerName: recipient.name || recipient.email,
      customerEmail: recipient.email,
      ...values,
    });
    if (!rendered) return { queued: false, reason: "event_disabled" };
    await enqueueEmail(
      recipient.email,
      "customer_event",
      { subject: rendered.subject, heading: rendered.subject, body: rendered.body, eventKey },
      `customer-event:${eventKey}:${userId}:${idempotencyKey}`.slice(0, 190),
    );
    return { queued: true };
  } catch (error) {
    console.error("[Email] Customer event enqueue failed:", error instanceof Error ? error.name : "UnknownError");
    return { queued: false, reason: "enqueue_error" };
  }
}

/**
 * Map an in-app notification to the automatic email event that should fire for
 * it. Explicit call-site overrides take precedence; otherwise the category is
 * used to pick a sensible default so every account notification still reaches
 * the customer by email.
 */
export function mapNotificationCategoryToEmailEvent(category: string | undefined): string {
  switch (category) {
    case "deposit": return "deposit_credited";
    case "withdrawal": return "withdrawal_requested";
    case "mining":
    case "mining_reward": return "mining_daily_earning";
    case "trading":
    case "trading_reward":
    case "transaction": return "account_update";
    case "security": return "account_security_alert";
    case "ledger_credit":
    case "ledger_debit": return "bonus_credited";
    default: return "account_update";
  }
}
