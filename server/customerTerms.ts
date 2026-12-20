/**
 * Customer Terms & Conditions service.
 *
 * Persists the administrator-editable Terms document as one JSON row in the
 * `app_settings` key/value table, serves it to the public Create Account form so
 * a customer reads the exact agreement before registering, records that the
 * customer accepted the live version at sign-up on `customer_controls`, and
 * writes an append-only audit entry for every administrator save and every
 * acceptance.
 *
 * Acceptance is captured once, at registration, and is version-scoped: the
 * stored record names the version that was live at sign-up. There is no
 * sign-in gate — the portal opens immediately for every signed-in account, and
 * existing accounts are never re-prompted.
 *
 * Fail-safe rules:
 *   - a malformed stored document falls back to the shipped default rather than
 *     rendering a broken page;
 *   - a hiccup while recording the sign-up acceptance never fails account
 *     creation (the write is bookkeeping, not a gate).
 */

import { desc, eq } from "drizzle-orm";
import { getAppSetting, getDb, setAppSetting } from "./db";
import { customerControls, v5AuditEvents } from "../drizzle/schema";
import {
  CUSTOMER_TERMS_SETTING_KEY,
  DEFAULT_CUSTOMER_TERMS,
  normalizeCustomerTermsContent,
  validateCustomerTermsContent,
  type CustomerTermsContent,
} from "@shared/customer-terms";

/** The live Terms document, normalised against the shipped default. */
export async function getCustomerTermsContent(): Promise<CustomerTermsContent> {
  const raw = await getAppSetting(CUSTOMER_TERMS_SETTING_KEY);
  if (!raw) return normalizeCustomerTermsContent(DEFAULT_CUSTOMER_TERMS);
  try {
    return normalizeCustomerTermsContent(JSON.parse(raw));
  } catch {
    // A malformed row must never break the gate; the next save replaces it.
    return normalizeCustomerTermsContent(DEFAULT_CUSTOMER_TERMS);
  }
}

async function writeAudit(entry: {
  actorUserId: number;
  action: string;
  entityId: string;
  reason: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await db.insert(v5AuditEvents).values({
      actorUserId: entry.actorUserId,
      action: entry.action,
      entityType: "customer_terms",
      entityId: entry.entityId,
      reason: entry.reason,
      reference: `customer-terms:${new Date().toISOString()}`,
      metadataJson: JSON.stringify(entry.metadata ?? {}),
    });
  } catch (error) {
    // An audit hiccup must never undo a completed save or acceptance; surface it
    // in the server log for follow-up.
    console.warn("customer terms audit write failed", error);
  }
}

/** Validate, persist and audit an administrator save of the Terms document. */
export async function saveCustomerTermsContent(
  updatedBy: number,
  value: unknown,
  reason?: string,
): Promise<CustomerTermsContent> {
  const errors = validateCustomerTermsContent(value);
  if (errors.length) throw new Error(errors[0]);
  const normalized = normalizeCustomerTermsContent(value);
  normalized.updatedAt = new Date().toISOString();
  await setAppSetting(CUSTOMER_TERMS_SETTING_KEY, JSON.stringify(normalized), updatedBy);
  await writeAudit({
    actorUserId: updatedBy,
    action: "customer_terms.administrator_saved",
    entityId: normalized.version,
    reason: (reason && reason.trim()) || "Administrator updated the customer Terms & Conditions",
    metadata: { version: normalized.version, sections: normalized.sections.length },
  });
  return normalized;
}

/**
 * Best-effort repair of the additive acceptance columns before writing them, so
 * a host that never ran the portal migration cannot fail the sign-up
 * acceptance write.
 */
async function repairAcceptanceSchema(): Promise<void> {
  try {
    const { ensureCustomerTermsSchema } = await import("./customer-terms/schema");
    await ensureCustomerTermsSchema();
  } catch (error) {
    console.error("[CustomerTerms] Lazy schema repair did not apply.", error instanceof Error ? error.name : "UnknownError");
  }
}

/**
 * Record a new customer's acceptance of the live Terms & Conditions at sign-up.
 * The stored record names the version that is live at that moment, so the
 * acceptance stays accurate even if an administrator edits the document later.
 *
 * This is bookkeeping, not a gate: a failed write is logged and never fails the
 * account creation it accompanies.
 */
export async function recordSignupTermsAcceptance(userId: number): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await repairAcceptanceSchema();
    const content = await getCustomerTermsContent();
    const now = new Date();
    await db
      .insert(customerControls)
      .values({ userId, termsAcceptedVersion: content.version, termsAcceptedAt: now })
      .onDuplicateKeyUpdate({ set: { termsAcceptedVersion: content.version, termsAcceptedAt: now } });
    await writeAudit({
      actorUserId: userId,
      action: "customer_terms.accepted",
      entityId: String(userId),
      reason: "Customer accepted the Terms & Conditions at registration",
      metadata: { version: content.version, at: "registration" },
    });
  } catch (error) {
    console.warn("[CustomerTerms] Could not record sign-up acceptance", error instanceof Error ? error.name : "UnknownError");
  }
}

/** Recent administrator saves and customer decisions, newest first. */
export async function listCustomerTermsAudit(limit = 50): Promise<
  Array<{ id: number; action: string; entityId: string; reason: string; createdAt: string }>
> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select({
      id: v5AuditEvents.id,
      action: v5AuditEvents.action,
      entityId: v5AuditEvents.entityId,
      reason: v5AuditEvents.reason,
      createdAt: v5AuditEvents.createdAt,
    })
    .from(v5AuditEvents)
    .where(eq(v5AuditEvents.entityType, "customer_terms"))
    .orderBy(desc(v5AuditEvents.createdAt))
    .limit(Math.min(Math.max(1, limit), 200));
  return rows.map((row) => ({
    id: row.id,
    action: row.action,
    entityId: row.entityId,
    reason: row.reason || "",
    createdAt: new Date(row.createdAt).toISOString(),
  }));
}
