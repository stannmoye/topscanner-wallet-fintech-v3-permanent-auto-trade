/**
 * Customer Terms & Conditions service.
 *
 * Persists the administrator-editable Terms document as one JSON row in the
 * `app_settings` key/value table, exposes it to the customer first-login gate,
 * records each customer's acceptance (versioned) on `customer_controls`, and
 * writes an append-only audit entry for every administrator save and every
 * customer decision.
 *
 * Fail-closed rules:
 *   - an acceptance is only recorded when the submitted version matches the
 *     live version, so a stale tab cannot satisfy a newer agreement;
 *   - a malformed stored document falls back to the shipped default rather than
 *     rendering a broken page.
 */

import { desc, eq } from "drizzle-orm";
import { getAppSetting, getDb, setAppSetting } from "./db";
import { customerControls, v5AuditEvents } from "../drizzle/schema";
import {
  CUSTOMER_TERMS_SETTING_KEY,
  DEFAULT_CUSTOMER_TERMS,
  isTermsAcceptanceCurrent,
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

export type CustomerTermsStatus = {
  version: string;
  accepted: boolean;
  acceptedVersion: string;
  acceptedAt: string | null;
  content: CustomerTermsContent;
};

/**
 * Best-effort repair of the additive acceptance columns before reading them, so
 * a host that never ran the portal migration cannot make the gate 500 (which
 * used to fail open and open the portal before the customer had accepted).
 */
async function repairAcceptanceSchema(): Promise<void> {
  try {
    const { ensureCustomerTermsSchema } = await import("./customer-terms/schema");
    await ensureCustomerTermsSchema();
  } catch (error) {
    console.error("[CustomerTerms] Lazy schema repair did not apply.", error instanceof Error ? error.name : "UnknownError");
  }
}

/** The gate decision plus the document to render, for the signed-in customer. */
export async function getCustomerTermsStatus(userId: number): Promise<CustomerTermsStatus> {
  const content = await getCustomerTermsContent();
  const db = await getDb();
  let acceptedVersion = "";
  let acceptedAt: string | null = null;
  if (db) {
    await repairAcceptanceSchema();
    const row = (
      await db
        .select({
          termsAcceptedVersion: customerControls.termsAcceptedVersion,
          termsAcceptedAt: customerControls.termsAcceptedAt,
        })
        .from(customerControls)
        .where(eq(customerControls.userId, userId))
        .limit(1)
    )[0];
    acceptedVersion = row?.termsAcceptedVersion ?? "";
    acceptedAt = row?.termsAcceptedAt ? new Date(row.termsAcceptedAt).toISOString() : null;
  }
  return {
    version: content.version,
    accepted: isTermsAcceptanceCurrent(acceptedVersion, content.version),
    acceptedVersion,
    acceptedAt,
    content,
  };
}

/**
 * Record the customer's yes/no answer. A "yes" is only stored when the
 * submitted version still matches the live version. A "no" is recorded as a
 * decline and never unlocks the portal.
 */
export async function recordCustomerTermsDecision(
  userId: number,
  input: { version: string; accepted: boolean },
): Promise<{ accepted: boolean; version: string }> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await repairAcceptanceSchema();
  const content = await getCustomerTermsContent();
  const submittedVersion = String(input.version || "").trim();

  if (!input.accepted) {
    await db
      .insert(customerControls)
      .values({ userId, termsDeclinedAt: new Date() })
      .onDuplicateKeyUpdate({ set: { termsDeclinedAt: new Date() } });
    await writeAudit({
      actorUserId: userId,
      action: "customer_terms.declined",
      entityId: String(userId),
      reason: "Customer declined the Terms & Conditions",
      metadata: { submittedVersion, liveVersion: content.version },
    });
    return { accepted: false, version: content.version };
  }

  if (submittedVersion !== content.version) {
    // The customer was shown an older version; do not record a stale acceptance.
    throw new Error("These Terms & Conditions have been updated. Please reload the page and review the current version.");
  }

  const now = new Date();
  await db
    .insert(customerControls)
    .values({ userId, termsAcceptedVersion: content.version, termsAcceptedAt: now })
    .onDuplicateKeyUpdate({ set: { termsAcceptedVersion: content.version, termsAcceptedAt: now } });
  await writeAudit({
    actorUserId: userId,
    action: "customer_terms.accepted",
    entityId: String(userId),
    reason: "Customer accepted the Terms & Conditions",
    metadata: { version: content.version },
  });
  return { accepted: true, version: content.version };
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
