/**
 * Administrator "Theme Colors" service (Stage 1: semantic tokens).
 *
 * The customer-portal themes declare semantic design tokens per
 * `:root[data-arb-theme="<theme>"]` (client/src/theme-system.css). This service
 * owns the durable store of administrator colour overrides: the defensive schema
 * ensure, the read the customer portal performs, and the audited administrator
 * save / restore actions.
 *
 * An override is stored ONLY when its colour differs from the shipped default
 * (see shared/theme-color-tokens.ts). "Restoring" therefore deletes the row and
 * the element falls back to the shipped stylesheet value — the default is never
 * copied into the database. Every write records an append-only row in
 * `v5_audit_events` with the acting administrator and the supplied reason.
 */
import { and, asc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { v5AuditEvents, v5ThemeColorOverrides, type V5ThemeColorOverrideRow } from "../drizzle/schema";
import {
  isArbitradeThemeId,
  isThemeColorTokenKey,
  normalizeThemeColorValue,
  THEME_COLOR_TOKENS,
  themeColorDefault,
  type ThemeColorOverrideRule,
  type ThemeColorScopeType,
} from "../shared/theme-color-tokens";
import { isThemeColorRegionId, regionExposesSlot } from "../shared/theme-color-regions";
import { getDb, getRawDbPool } from "./db";

// ---------------------------------------------------------------------------
// Schema (defensive, memoized)
// ---------------------------------------------------------------------------

const CREATE_OVERRIDES_SQL = `CREATE TABLE IF NOT EXISTS v5_theme_color_overrides (
  id int NOT NULL AUTO_INCREMENT,
  theme varchar(40) NOT NULL,
  scopeType enum('token','region') NOT NULL DEFAULT 'token',
  tokenKey varchar(40) NOT NULL DEFAULT '',
  regionKey varchar(60) NOT NULL DEFAULT '',
  slot varchar(40) NOT NULL DEFAULT '',
  colorValue varchar(64) NOT NULL,
  enabled tinyint(1) NOT NULL DEFAULT 1,
  createdBy int NULL,
  updatedBy int NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY v5_theme_color_overrides_target (theme, scopeType, tokenKey, regionKey, slot),
  KEY v5_theme_color_overrides_theme_idx (theme, scopeType, enabled)
) ENGINE=InnoDB`;

let overridesSchemaReady: Promise<void> | null = null;

/** Idempotently ensure the override table exists (memoized). */
export function ensureThemeColorOverridesSchema(): Promise<void> {
  if (overridesSchemaReady) return overridesSchemaReady;
  overridesSchemaReady = (async () => {
    try {
      if (!process.env.DATABASE_URL) return;
      const pool = await getRawDbPool();
      if (!pool) return;
      await pool.query(CREATE_OVERRIDES_SQL);
    } catch (error) {
      overridesSchemaReady = null;
      console.error("[ThemeColors] Failed to ensure schema:", error instanceof Error ? error.message : "UnknownError");
    }
  })();
  return overridesSchemaReady;
}

async function requireDb() {
  await ensureThemeColorOverridesSchema();
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Theme colour editing is temporarily unavailable." });
  return db;
}

function toIso(value: unknown): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

export type ThemeColorOverride = ThemeColorOverrideRule & {
  createdBy: number | null;
  updatedBy: number | null;
  createdAt: string;
  updatedAt: string;
};

function asOverride(row: V5ThemeColorOverrideRow): ThemeColorOverride {
  return {
    id: row.id,
    theme: row.theme,
    scopeType: row.scopeType as ThemeColorScopeType,
    tokenKey: row.tokenKey ?? "",
    regionKey: row.regionKey ?? "",
    slot: row.slot ?? "",
    colorValue: row.colorValue,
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
      entityType: "theme_color_override",
      entityId,
      reason: reason.slice(0, 500),
      reference: `theme-color-override:${entityId}`,
      metadataJson: metadata ? JSON.stringify(metadata) : null,
    });
  } catch {
    // Audit is best-effort; it must not fail the administrative action.
  }
}

/** Every override, for the administrator editor. */
export async function listAdminThemeColorOverrides(): Promise<ThemeColorOverride[]> {
  const db = await requireDb();
  const rows = await db.select().from(v5ThemeColorOverrides).orderBy(asc(v5ThemeColorOverrides.theme), asc(v5ThemeColorOverrides.scopeType), asc(v5ThemeColorOverrides.id));
  return rows.map(asOverride);
}

/** Enabled overrides in the minimal shape the customer portal applies. */
export async function listPublishedThemeColorOverrides(): Promise<ThemeColorOverrideRule[]> {
  const db = await requireDb();
  const rows = await db.select().from(v5ThemeColorOverrides).where(eq(v5ThemeColorOverrides.enabled, true)).orderBy(asc(v5ThemeColorOverrides.id));
  return rows.map((row) => {
    const override = asOverride(row);
    return {
      id: override.id,
      theme: override.theme,
      scopeType: override.scopeType,
      tokenKey: override.tokenKey,
      regionKey: override.regionKey,
      slot: override.slot,
      colorValue: override.colorValue,
      enabled: override.enabled,
    };
  });
}

export interface SaveThemeColorInput {
  theme: unknown;
  scopeType?: unknown;
  tokenKey?: unknown;
  regionKey?: unknown;
  slot?: unknown;
  colorValue: unknown;
  enabled?: boolean;
  reason: string;
}

async function findOverride(db: Awaited<ReturnType<typeof requireDb>>, theme: string, scopeType: ThemeColorScopeType, tokenKey: string, regionKey: string, slot: string) {
  return (await db
    .select()
    .from(v5ThemeColorOverrides)
    .where(and(
      eq(v5ThemeColorOverrides.theme, theme),
      eq(v5ThemeColorOverrides.scopeType, scopeType),
      eq(v5ThemeColorOverrides.tokenKey, tokenKey),
      eq(v5ThemeColorOverrides.regionKey, regionKey),
      eq(v5ThemeColorOverrides.slot, slot),
    ))
    .limit(1))[0];
}

async function deleteOverrideRows(db: Awaited<ReturnType<typeof requireDb>>, theme: string, scopeType: ThemeColorScopeType, tokenKey: string, regionKey: string, slot: string): Promise<void> {
  await db.delete(v5ThemeColorOverrides).where(and(
    eq(v5ThemeColorOverrides.theme, theme),
    eq(v5ThemeColorOverrides.scopeType, scopeType),
    eq(v5ThemeColorOverrides.tokenKey, tokenKey),
    eq(v5ThemeColorOverrides.regionKey, regionKey),
    eq(v5ThemeColorOverrides.slot, slot),
  ));
}

/**
 * Save one override — a theme token (Layer 1) or a region slot (Layer 2).
 *
 * For a token, saving the shipped default colour is treated as a restore: the row
 * is removed so the element falls back to the stylesheet value. Region rules have
 * no shipped default (they are clusters of existing elements), so a region colour
 * is always stored; its Restore button removes the row.
 */
export async function saveThemeColorOverride(actorUserId: number, input: SaveThemeColorInput): Promise<ThemeColorOverride | null> {
  const theme = input.theme;
  if (!isArbitradeThemeId(theme)) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a recognised theme." });
  const scopeType: ThemeColorScopeType = input.scopeType === "region" ? "region" : "token";
  const color = normalizeThemeColorValue(input.colorValue);
  if (!color) throw new TRPCError({ code: "BAD_REQUEST", message: "Enter a valid colour (hex, rgb or hsl)." });

  // Resolve the target columns for the chosen scope. token scope uses tokenKey;
  // region scope uses regionKey + slot. They are mutually exclusive.
  let tokenKey = "";
  let regionKey = "";
  let slot = "";
  if (scopeType === "token") {
    tokenKey = typeof input.tokenKey === "string" ? input.tokenKey.trim() : "";
    if (!isThemeColorTokenKey(tokenKey)) throw new TRPCError({ code: "BAD_REQUEST", message: "That theme colour is not recognised." });
  } else {
    regionKey = typeof input.regionKey === "string" ? input.regionKey.trim() : "";
    slot = typeof input.slot === "string" ? input.slot.trim() : "";
    if (!isThemeColorRegionId(regionKey) || !regionExposesSlot(regionKey, slot)) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "That page region or colour slot is not recognised." });
    }
  }
  const enabled = input.enabled === false ? false : true;

  const db = await requireDb();

  // Saving a token's shipped default restores the original colour: store nothing.
  const shippedDefault = scopeType === "token" ? normalizeThemeColorValue(themeColorDefault(theme, tokenKey)) : null;
  if (scopeType === "token" && shippedDefault && shippedDefault === color) {
    await deleteOverrideRows(db, theme, scopeType, tokenKey, "", "");
    await recordAudit(actorUserId, "content.theme_color.reset", `${theme}:${tokenKey}`, input.reason, { theme, scopeType, tokenKey, color, restoredToDefault: true });
    return null;
  }

  const existing = await findOverride(db, theme, scopeType, tokenKey, regionKey, slot);
  if (existing) {
    await db.update(v5ThemeColorOverrides).set({ colorValue: color, enabled, updatedBy: actorUserId }).where(eq(v5ThemeColorOverrides.id, existing.id));
    await recordAudit(actorUserId, "content.theme_color.updated", String(existing.id), input.reason, { theme, scopeType, tokenKey, regionKey, slot, color, enabled });
    const row = await findOverride(db, theme, scopeType, tokenKey, regionKey, slot);
    return row ? asOverride(row) : null;
  }

  const result = await db.insert(v5ThemeColorOverrides).values({
    theme, scopeType, tokenKey, regionKey, slot, colorValue: color, enabled,
    createdBy: actorUserId, updatedBy: actorUserId,
  });
  const id = Number(result[0].insertId);
  await recordAudit(actorUserId, "content.theme_color.created", String(id), input.reason, { theme, scopeType, tokenKey, regionKey, slot, color, enabled });
  const row = (await db.select().from(v5ThemeColorOverrides).where(eq(v5ThemeColorOverrides.id, id)).limit(1))[0];
  return row ? asOverride(row) : null;
}

/** Restore one token to its shipped default by deleting its override. */
export async function resetThemeColorToken(actorUserId: number, input: { theme: unknown; tokenKey: unknown; reason: string }): Promise<{ success: true }> {
  if (!isArbitradeThemeId(input.theme)) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a recognised theme." });
  const tokenKey = typeof input.tokenKey === "string" ? input.tokenKey.trim() : "";
  if (!isThemeColorTokenKey(tokenKey)) throw new TRPCError({ code: "BAD_REQUEST", message: "That theme colour is not recognised." });
  const db = await requireDb();
  await deleteOverrideRows(db, input.theme, "token", tokenKey, "", "");
  await recordAudit(actorUserId, "content.theme_color.reset", `${input.theme}:${tokenKey}`, input.reason, { theme: input.theme, scopeType: "token", tokenKey });
  return { success: true };
}

/** Restore one region slot to its shipped look by deleting its override. */
export async function resetThemeColorRegion(actorUserId: number, input: { theme: unknown; regionKey: unknown; slot: unknown; reason: string }): Promise<{ success: true }> {
  if (!isArbitradeThemeId(input.theme)) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a recognised theme." });
  const regionKey = typeof input.regionKey === "string" ? input.regionKey.trim() : "";
  const slot = typeof input.slot === "string" ? input.slot.trim() : "";
  if (!isThemeColorRegionId(regionKey) || !regionExposesSlot(regionKey, slot)) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "That page region or colour slot is not recognised." });
  }
  const db = await requireDb();
  await deleteOverrideRows(db, input.theme, "region", "", regionKey, slot);
  await recordAudit(actorUserId, "content.theme_color.reset", `${input.theme}:${regionKey}:${slot}`, input.reason, { theme: input.theme, scopeType: "region", regionKey, slot });
  return { success: true };
}

/** Restore an entire theme to its shipped defaults by deleting every override. */
export async function resetThemeColors(actorUserId: number, input: { theme: unknown; reason: string }): Promise<{ success: true; removed: number }> {
  if (!isArbitradeThemeId(input.theme)) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a recognised theme." });
  const db = await requireDb();
  const existing = await db.select().from(v5ThemeColorOverrides).where(eq(v5ThemeColorOverrides.theme, input.theme));
  await db.delete(v5ThemeColorOverrides).where(eq(v5ThemeColorOverrides.theme, input.theme));
  await recordAudit(actorUserId, "content.theme_color.reset_theme", input.theme, input.reason, { theme: input.theme, removed: existing.length });
  return { success: true, removed: existing.length };
}

export interface CopyThemePaletteInput {
  fromTheme: unknown;
  toTheme: unknown;
  includeRegions?: boolean;
  reason: string;
}

/**
 * Copy one theme's colours onto another theme. For every token the target theme
 * ends up with the SOURCE theme's effective colour — an override is stored only
 * where that differs from the target's own shipped default, and any target row
 * that would equal the target default is removed. Optionally copies the source
 * theme's region-slot rules too. One audited action.
 */
export async function copyThemePalette(actorUserId: number, input: CopyThemePaletteInput): Promise<{ copied: number; removed: number }> {
  if (!isArbitradeThemeId(input.fromTheme)) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a recognised source theme." });
  if (!isArbitradeThemeId(input.toTheme)) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose a recognised target theme." });
  if (input.fromTheme === input.toTheme) throw new TRPCError({ code: "BAD_REQUEST", message: "Choose two different themes to copy between." });
  const includeRegions = input.includeRegions === true;

  const db = await requireDb();
  const sourceRows = await db.select().from(v5ThemeColorOverrides).where(eq(v5ThemeColorOverrides.theme, input.fromTheme));
  const sourceTokenByKey = new Map<string, string>();
  const sourceRegionByKey = new Map<string, string>();
  for (const row of sourceRows) {
    if (row.scopeType === "token") sourceTokenByKey.set(row.tokenKey ?? "", row.colorValue);
    else sourceRegionByKey.set(`${row.regionKey ?? ""}:${row.slot ?? ""}`, row.colorValue);
  }

  let copied = 0;
  let removed = 0;

  // Tokens: the target must show the source theme's effective colour.
  for (const token of THEME_COLOR_TOKENS) {
    const sourceEffective = normalizeThemeColorValue(sourceTokenByKey.get(token.key) ?? themeColorDefault(input.fromTheme, token.key));
    const targetDefault = normalizeThemeColorValue(themeColorDefault(input.toTheme, token.key));
    const existing = await findOverride(db, input.toTheme, "token", token.key, "", "");
    if (!sourceEffective || (targetDefault && targetDefault === sourceEffective)) {
      if (existing) {
        await deleteOverrideRows(db, input.toTheme, "token", token.key, "", "");
        removed += 1;
      }
      continue;
    }
    if (existing) {
      await db.update(v5ThemeColorOverrides).set({ colorValue: sourceEffective, enabled: true, updatedBy: actorUserId }).where(eq(v5ThemeColorOverrides.id, existing.id));
    } else {
      await db.insert(v5ThemeColorOverrides).values({ theme: input.toTheme, scopeType: "token", tokenKey: token.key, regionKey: "", slot: "", colorValue: sourceEffective, enabled: true, createdBy: actorUserId, updatedBy: actorUserId });
    }
    copied += 1;
  }

  // Region slots: copied only on request, and only when the target region exists.
  if (includeRegions) {
    for (const [key, colorValue] of sourceRegionByKey) {
      const [regionKey, slot] = key.split(":");
      if (!isThemeColorRegionId(regionKey) || !regionExposesSlot(regionKey, slot)) continue;
      const color = normalizeThemeColorValue(colorValue);
      if (!color) continue;
      const existing = await findOverride(db, input.toTheme, "region", "", regionKey, slot);
      if (existing) {
        await db.update(v5ThemeColorOverrides).set({ colorValue: color, enabled: true, updatedBy: actorUserId }).where(eq(v5ThemeColorOverrides.id, existing.id));
      } else {
        await db.insert(v5ThemeColorOverrides).values({ theme: input.toTheme, scopeType: "region", tokenKey: "", regionKey, slot, colorValue: color, enabled: true, createdBy: actorUserId, updatedBy: actorUserId });
      }
      copied += 1;
    }
  }

  await recordAudit(actorUserId, "content.theme_color.copied", `${input.fromTheme}->${input.toTheme}`, input.reason, { fromTheme: input.fromTheme, toTheme: input.toTheme, includeRegions, copied, removed });
  return { copied, removed };
}
