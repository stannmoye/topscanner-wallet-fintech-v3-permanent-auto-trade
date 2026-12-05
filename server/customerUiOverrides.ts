/**
 * Administrator "Edit Content → Customer UI" service.
 *
 * Customers cannot be given a translation-dictionary refactor cheaply, so the
 * administrator edits existing customer copy by storing search/replace rules and
 * having the customer portal apply them to the live DOM at runtime (see
 * client/src/lib/ui-override-engine.ts). This module owns the durable store: the
 * defensive schema ensure, the read the customer portal performs, and the audited
 * administrator create/update/delete/enable actions.
 *
 * Every write records an append-only row in `v5_audit_events` with the acting
 * administrator and the supplied reason, matching the other admin surfaces.
 */
import { asc, desc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { customerUiOverrides, v5AuditEvents, type CustomerUiOverrideRow } from "../drizzle/schema";
import {
  normalizeCustomerUiOverrideInput,
  type CustomerUiOverride,
  type CustomerUiOverrideRule,
} from "../shared/customer-ui-overrides";
import { getDb, getRawDbPool } from "./db";

// ---------------------------------------------------------------------------
// Schema (defensive, memoized)
// ---------------------------------------------------------------------------

const CREATE_OVERRIDES_SQL = `CREATE TABLE IF NOT EXISTS customer_ui_overrides (
  id int NOT NULL AUTO_INCREMENT,
  scopeType enum('section','global') NOT NULL DEFAULT 'section',
  section varchar(64) NULL,
  searchText varchar(400) NOT NULL,
  replaceText varchar(400) NOT NULL,
  matchMode enum('contains','exact') NOT NULL DEFAULT 'contains',
  enabled tinyint(1) NOT NULL DEFAULT 1,
  createdBy int NULL,
  updatedBy int NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY customer_ui_overrides_scope_idx (scopeType, section, enabled)
) ENGINE=InnoDB`;

let overridesSchemaReady: Promise<void> | null = null;

/** Idempotently ensure the override table exists (memoized). */
export function ensureCustomerUiOverridesSchema(): Promise<void> {
  if (overridesSchemaReady) return overridesSchemaReady;
  overridesSchemaReady = (async () => {
    try {
      if (!process.env.DATABASE_URL) return;
      const pool = await getRawDbPool();
      if (!pool) return;
      await pool.query(CREATE_OVERRIDES_SQL);
    } catch (error) {
      overridesSchemaReady = null;
      console.error("[CustomerUiOverrides] Failed to ensure schema:", error instanceof Error ? error.message : "UnknownError");
    }
  })();
  return overridesSchemaReady;
}

async function requireDb() {
  await ensureCustomerUiOverridesSchema();
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Customer UI content editing is temporarily unavailable." });
  return db;
}

function toIso(value: unknown): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function asOverride(row: CustomerUiOverrideRow): CustomerUiOverride {
  return {
    id: row.id,
    scopeType: row.scopeType as CustomerUiOverride["scopeType"],
    section: row.section ?? null,
    searchText: row.searchText,
    replaceText: row.replaceText,
    matchMode: row.matchMode as CustomerUiOverride["matchMode"],
    enabled: Boolean(row.enabled),
    createdBy: row.createdBy ?? null,
    updatedBy: row.updatedBy ?? null,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
  };
}

async function recordAudit(adminId: number, action: string, entityId: string, reason: string, metadata?: unknown): Promise<void> {
  try {
    const db = await getDb();
    if (!db) return;
    await db.insert(v5AuditEvents).values({
      actorUserId: adminId,
      action,
      entityType: "customer_ui_override",
      entityId,
      reason: reason.slice(0, 500),
      reference: `customer-ui-override:${entityId}`,
      metadataJson: metadata ? JSON.stringify(metadata) : null,
    });
  } catch {
    // Audit is best-effort; it must not fail the administrative action.
  }
}

/** Every rule, for the administrator editor (newest updates first). */
export async function listAdminUiOverrides(): Promise<CustomerUiOverride[]> {
  const db = await requireDb();
  const rows = await db.select().from(customerUiOverrides).orderBy(asc(customerUiOverrides.scopeType), asc(customerUiOverrides.section), asc(customerUiOverrides.id));
  return rows.map(asOverride);
}

/** Enabled rules in the minimal shape the customer portal applies to the DOM. */
export async function listEnabledCustomerUiOverrides(): Promise<CustomerUiOverrideRule[]> {
  const db = await requireDb();
  const rows = await db.select().from(customerUiOverrides).where(eq(customerUiOverrides.enabled, true)).orderBy(asc(customerUiOverrides.id));
  return rows.map((row) => {
    const override = asOverride(row);
    return {
      id: override.id,
      scopeType: override.scopeType,
      section: override.section,
      searchText: override.searchText,
      replaceText: override.replaceText,
      matchMode: override.matchMode,
      enabled: override.enabled,
    };
  });
}

export interface SaveUiOverrideInput {
  id?: number;
  scopeType: unknown;
  section?: unknown;
  searchText: unknown;
  replaceText: unknown;
  matchMode: unknown;
  enabled?: boolean;
  reason: string;
}

export async function saveUiOverride(actorUserId: number, input: SaveUiOverrideInput): Promise<CustomerUiOverride> {
  const { value, errors } = normalizeCustomerUiOverrideInput(input);
  if (errors.length) throw new TRPCError({ code: "BAD_REQUEST", message: errors.join(" ") });
  const db = await requireDb();
  const enabled = input.enabled === false ? false : true;

  if (input.id) {
    const existing = (await db.select().from(customerUiOverrides).where(eq(customerUiOverrides.id, input.id)).limit(1))[0];
    if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "That customer UI rule no longer exists." });
    await db.update(customerUiOverrides).set({
      scopeType: value.scopeType,
      section: value.section,
      searchText: value.searchText,
      replaceText: value.replaceText,
      matchMode: value.matchMode,
      enabled,
      updatedBy: actorUserId,
    }).where(eq(customerUiOverrides.id, input.id));
    await recordAudit(actorUserId, "content.ui_override.updated", String(input.id), input.reason, {
      scopeType: value.scopeType,
      section: value.section,
      searchText: value.searchText,
      replaceText: value.replaceText,
      matchMode: value.matchMode,
      enabled,
    });
    const row = (await db.select().from(customerUiOverrides).where(eq(customerUiOverrides.id, input.id)).limit(1))[0];
    return asOverride(row);
  }

  const result = await db.insert(customerUiOverrides).values({
    scopeType: value.scopeType,
    section: value.section,
    searchText: value.searchText,
    replaceText: value.replaceText,
    matchMode: value.matchMode,
    enabled,
    createdBy: actorUserId,
    updatedBy: actorUserId,
  });
  const id = Number(result[0].insertId);
  await recordAudit(actorUserId, "content.ui_override.created", String(id), input.reason, {
    scopeType: value.scopeType,
    section: value.section,
    searchText: value.searchText,
    replaceText: value.replaceText,
    matchMode: value.matchMode,
    enabled,
  });
  const row = (await db.select().from(customerUiOverrides).where(eq(customerUiOverrides.id, id)).limit(1))[0];
  return asOverride(row);
}

export async function deleteUiOverride(actorUserId: number, id: number, reason: string): Promise<{ success: true }> {
  const db = await requireDb();
  const existing = (await db.select().from(customerUiOverrides).where(eq(customerUiOverrides.id, id)).limit(1))[0];
  if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "That customer UI rule no longer exists." });
  await db.delete(customerUiOverrides).where(eq(customerUiOverrides.id, id));
  await recordAudit(actorUserId, "content.ui_override.deleted", String(id), reason, {
    searchText: existing.searchText,
    replaceText: existing.replaceText,
    section: existing.section,
  });
  return { success: true };
}

export async function setUiOverrideEnabled(actorUserId: number, id: number, enabled: boolean, reason: string): Promise<CustomerUiOverride> {
  const db = await requireDb();
  const existing = (await db.select().from(customerUiOverrides).where(eq(customerUiOverrides.id, id)).limit(1))[0];
  if (!existing) throw new TRPCError({ code: "NOT_FOUND", message: "That customer UI rule no longer exists." });
  await db.update(customerUiOverrides).set({ enabled, updatedBy: actorUserId }).where(eq(customerUiOverrides.id, id));
  await recordAudit(actorUserId, enabled ? "content.ui_override.enabled" : "content.ui_override.disabled", String(id), reason, { enabled });
  const row = (await db.select().from(customerUiOverrides).where(eq(customerUiOverrides.id, id)).limit(1))[0];
  return asOverride(row);
}

/** How many audit rows to scan when building a page's change history. */
const HISTORY_SCAN_LIMIT = 400;

export interface UiOverrideHistoryEntry {
  id: number;
  action: string;
  entityId: string;
  reason: string;
  actorUserId: number | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

/**
 * Recent administrator changes that affected one customer page, newest first.
 * Built from the append-only `v5_audit_events` trail: rules scoped to the page
 * plus global rules are included, since both change what the page shows.
 */
export async function listUiOverrideHistory(section: unknown, limit = 100): Promise<UiOverrideHistoryEntry[]> {
  const page = String(section ?? "").trim().slice(0, 64);
  if (!page) return [];
  await ensureCustomerUiOverridesSchema();
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(v5AuditEvents)
    .where(eq(v5AuditEvents.entityType, "customer_ui_override"))
    .orderBy(desc(v5AuditEvents.id))
    .limit(HISTORY_SCAN_LIMIT);
  const entries: UiOverrideHistoryEntry[] = [];
  for (const row of rows) {
    let metadata: Record<string, unknown> | null = null;
    if (row.metadataJson) {
      try {
        const parsed = JSON.parse(row.metadataJson);
        metadata = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
      } catch {
        metadata = null;
      }
    }
    const scopeType = metadata && typeof metadata.scopeType === "string" ? metadata.scopeType : null;
    const metaSection = metadata && typeof metadata.section === "string" ? metadata.section : null;
    if (scopeType !== "global" && metaSection !== page) continue;
    entries.push({
      id: row.id,
      action: row.action,
      entityId: row.entityId,
      reason: row.reason ?? "",
      actorUserId: row.actorUserId ?? null,
      metadata,
      createdAt: toIso(row.createdAt),
    });
    if (entries.length >= limit) break;
  }
  return entries;
}
