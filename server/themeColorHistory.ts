/**
 * Unified "Theme Colors" audit history.
 *
 * Every Theme Colors write — palette token, region slot, restore, copy — records
 * an append-only row in `v5_audit_events` (entityType `theme_color_override`,
 * see server/themeColors.ts). This module reads them newest-first so an
 * administrator can review every colour change in one place and revert any one
 * of them with a single action.
 *
 * It is a read-only governance view: it never writes, and it is only reachable
 * through an `adminProcedure` (role-gated and rate-limited like every other
 * administrator endpoint).
 */
import { desc, eq } from "drizzle-orm";
import { v5AuditEvents } from "../drizzle/schema";
import { getDb } from "./db";
import { THEME_COLOR_AUDIT_ENTITY } from "./themeColors";

export interface ThemeColorHistoryEntry {
  id: number;
  action: string;
  entityId: string;
  reason: string;
  actorUserId: number | null;
  metadata: Record<string, unknown> | null;
  /** True when the recorded change carries the undo information a revert needs. */
  revertible: boolean;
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

/** Clamp the requested page size into the supported bound. */
export function clampThemeColorLimit(limit?: number): number {
  if (limit === undefined || limit === null) return DEFAULT_LIMIT;
  if (!Number.isFinite(limit)) return DEFAULT_LIMIT;
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_LIMIT);
}

/** Recent administrator Theme Colors changes, newest first, bounded. */
export async function listThemeColorHistory(options: { limit?: number } = {}): Promise<ThemeColorHistoryEntry[]> {
  const limit = clampThemeColorLimit(options.limit);
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(v5AuditEvents)
    .where(eq(v5AuditEvents.entityType, THEME_COLOR_AUDIT_ENTITY))
    .orderBy(desc(v5AuditEvents.id))
    .limit(HISTORY_SCAN_LIMIT);

  const entries: ThemeColorHistoryEntry[] = [];
  for (const row of rows) {
    const metadata = parseMetadata(row.metadataJson);
    entries.push({
      id: row.id,
      action: row.action,
      entityId: row.entityId,
      reason: row.reason ?? "",
      actorUserId: row.actorUserId ?? null,
      metadata,
      revertible: Array.isArray(metadata?.changes) && (metadata?.changes as unknown[]).length > 0,
      createdAt: toIso(row.createdAt),
    });
    if (entries.length >= limit) break;
  }
  return entries;
}
