/**
 * Unified "Edit Content" audit history.
 *
 * The Edit Content console has two main menus — Customer UI overrides and the
 * Customer Database editor — and each writes its own append-only rows into
 * `v5_audit_events` (entityType `customer_ui_override` and `customer_record`).
 * This module merges both trails into a single newest-first feed so an
 * administrator can review every Edit Content change in one place.
 *
 * It is a read-only governance view: it never writes, and it is only reachable
 * through an `adminProcedure` (role-gated and rate-limited like every other
 * administrator endpoint).
 */
import { desc, inArray } from "drizzle-orm";
import { v5AuditEvents } from "../drizzle/schema";
import { getDb } from "./db";

export const EDIT_CONTENT_UI_ENTITY = "customer_ui_override";
export const EDIT_CONTENT_DB_ENTITY = "customer_record";

export type EditContentKind = "ui" | "database";

export interface EditContentHistoryEntry {
  id: number;
  kind: EditContentKind;
  action: string;
  entityType: string;
  entityId: string;
  reason: string;
  actorUserId: number | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

/** The most recent entries the scan will ever load before trimming to `limit`. */
const HISTORY_SCAN_LIMIT = 500;
const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;

function toIso(value: unknown): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function parseMetadata(raw: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Which audit entity types a request covers. `undefined` means both menus. */
export function resolveEditContentEntities(kind?: EditContentKind): string[] {
  if (kind === "ui") return [EDIT_CONTENT_UI_ENTITY];
  if (kind === "database") return [EDIT_CONTENT_DB_ENTITY];
  return [EDIT_CONTENT_UI_ENTITY, EDIT_CONTENT_DB_ENTITY];
}

/** Clamp the requested page size into the supported bound. */
export function clampEditContentLimit(limit?: number): number {
  if (limit === undefined || limit === null) return DEFAULT_LIMIT;
  if (!Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_LIMIT);
}

/**
 * Recent administrator changes from both Edit Content menus, newest first.
 * Bounded: the underlying scan is capped, and the returned list is trimmed to
 * the clamped limit.
 */
export async function listEditContentHistory(
  options: { limit?: number; kind?: EditContentKind } = {},
): Promise<EditContentHistoryEntry[]> {
  const limit = clampEditContentLimit(options.limit);
  const entities = resolveEditContentEntities(options.kind);
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(v5AuditEvents)
    .where(inArray(v5AuditEvents.entityType, entities))
    .orderBy(desc(v5AuditEvents.id))
    .limit(HISTORY_SCAN_LIMIT);

  const entries: EditContentHistoryEntry[] = [];
  for (const row of rows) {
    entries.push({
      id: row.id,
      kind: row.entityType === EDIT_CONTENT_DB_ENTITY ? "database" : "ui",
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      reason: row.reason ?? "",
      actorUserId: row.actorUserId ?? null,
      metadata: parseMetadata(row.metadataJson),
      createdAt: toIso(row.createdAt),
    });
    if (entries.length >= limit) break;
  }
  return entries;
}
