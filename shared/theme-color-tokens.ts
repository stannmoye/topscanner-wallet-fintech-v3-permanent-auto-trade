// Shared contract for the administrator "Theme Colors" feature (Stage 1: tokens).
//
// Every customer-portal theme declares the same semantic design tokens on
// `:root[data-arb-theme="<theme>"]` (see client/src/theme-system.css). This module
// is the single registry of those tokens and of the SHIPPED DEFAULT value of each
// token for each theme, so the administrator console can:
//
//   * show the original colour of every slot (the safety net), and
//   * "restore to default" by simply deleting an override — the element then
//     falls back to the shipped stylesheet value, which is never copied into the
//     database.
//
// It also owns the pure colour validation and the pure CSS builder, so the admin
// console, the customer portal runtime engine and the server all agree on exactly
// the same semantics. Region/scoped rules (Layer 2) live in
// shared/theme-color-regions.ts; the durable store already carries their columns.

import { THEME_COLOR_REGIONS, regionExposesSlot, themeColorRegion, themeColorSlot } from "./theme-color-regions";

/** The six shipped themes, in canonical product order. */
export const ARBITRADE_THEME_IDS = [
  "original",
  "midnight-premium",
  "clean-light",
  "emerald-finance",
  "aurora-modern",
  "gold-luxe",
] as const;

export type ArbitradeThemeId = (typeof ARBITRADE_THEME_IDS)[number];

export const THEME_COLOR_SCOPE_TYPES = ["token", "region"] as const;
export type ThemeColorScopeType = (typeof THEME_COLOR_SCOPE_TYPES)[number];

/** Longest stored colour string (hex / rgb / hsl fit comfortably). */
export const MAX_THEME_COLOR_LENGTH = 64;

/** Semantic token group used to lay the picker out in labelled sections. */
export type ThemeColorTokenGroup = "canvas" | "border" | "text" | "accent" | "status" | "focus";

export const THEME_COLOR_GROUP_LABELS: Record<ThemeColorTokenGroup, string> = {
  canvas: "Canvas & surfaces",
  border: "Borders",
  text: "Text",
  accent: "Accent & brand",
  status: "Status colours",
  focus: "Focus",
};

export type ThemeColorTokenDef = {
  /** Stable key stored in the database and used to build the rule. */
  key: string;
  /** The CSS custom property the token ultimately sets. */
  cssVar: string;
  label: string;
  group: ThemeColorTokenGroup;
  help?: string;
};

export const THEME_COLOR_TOKENS: readonly ThemeColorTokenDef[] = [
  { key: "canvas", cssVar: "--arb-color-canvas", label: "Page background", group: "canvas", help: "The base page colour behind everything." },
  { key: "surface", cssVar: "--arb-color-surface", label: "Surface", group: "canvas", help: "Cards, panels and containers." },
  { key: "surface-raised", cssVar: "--arb-color-surface-raised", label: "Raised surface", group: "canvas", help: "Menus, popovers and elevated containers." },
  { key: "surface-sunken", cssVar: "--arb-color-surface-sunken", label: "Sunken surface", group: "canvas", help: "Inset wells and secondary backgrounds." },
  { key: "border", cssVar: "--arb-color-border", label: "Border", group: "border", help: "Dividers and container outlines." },
  { key: "border-strong", cssVar: "--arb-color-border-strong", label: "Strong border", group: "border", help: "Emphasised outlines." },
  { key: "text", cssVar: "--arb-color-text", label: "Primary text", group: "text", help: "Headings and body copy." },
  { key: "text-soft", cssVar: "--arb-color-text-soft", label: "Soft text", group: "text", help: "Secondary copy." },
  { key: "text-muted", cssVar: "--arb-color-text-muted", label: "Muted text", group: "text", help: "Captions and helper text." },
  { key: "accent", cssVar: "--arb-color-accent", label: "Accent", group: "accent", help: "Primary buttons, links and highlights." },
  { key: "accent-soft", cssVar: "--arb-color-accent-soft", label: "Accent soft", group: "accent", help: "Tinted accent backgrounds." },
  { key: "gold", cssVar: "--arb-color-gold", label: "Gold", group: "accent", help: "Premium / gold accents." },
  { key: "info", cssVar: "--arb-color-info", label: "Info", group: "status", help: "Informational messages." },
  { key: "warning", cssVar: "--arb-color-warning", label: "Warning", group: "status", help: "Warnings and cautions." },
  { key: "danger", cssVar: "--arb-color-danger", label: "Danger", group: "status", help: "Errors and destructive actions." },
  { key: "decorative", cssVar: "--arb-color-decorative", label: "Decorative", group: "status", help: "Charts and decorative highlights." },
  { key: "focus-ring", cssVar: "--arb-focus-ring", label: "Focus ring", group: "focus", help: "Keyboard focus outline." },
] as const;

const TOKEN_BY_KEY = new Map(THEME_COLOR_TOKENS.map((token) => [token.key, token]));

export function isArbitradeThemeId(value: unknown): value is ArbitradeThemeId {
  return typeof value === "string" && (ARBITRADE_THEME_IDS as readonly string[]).includes(value);
}

export function isThemeColorTokenKey(value: unknown): value is string {
  return typeof value === "string" && TOKEN_BY_KEY.has(value);
}

export function themeColorToken(key: string): ThemeColorTokenDef | null {
  return TOKEN_BY_KEY.get(key) ?? null;
}

/**
 * The shipped default value of every token for every theme, lifted verbatim from
 * client/src/theme-system.css. `null` means the shipped theme does not declare
 * that token (the console shows it as "not set in this theme"). These values are
 * the restore target and are NEVER overwritten or copied into the database.
 */
export const THEME_COLOR_DEFAULTS: Record<ArbitradeThemeId, Record<string, string | null>> = {
  original: {
    canvas: "#0b1422", surface: "#101d2d", "surface-raised": "#142338", "surface-sunken": null,
    border: "#22344a", "border-strong": null,
    text: "#e9f0f7", "text-soft": "#b7c4d1", "text-muted": "#8295aa",
    accent: "#7ce7c2", "accent-soft": null, gold: null,
    info: "#8eb7ff", warning: "#f5c56b", danger: "#fa8c87", decorative: "#c7a6ff",
    "focus-ring": "#7ce7c2",
  },
  "midnight-premium": {
    canvas: "#070b18", surface: "#10172b", "surface-raised": "#18223b", "surface-sunken": null,
    border: "#303d5c", "border-strong": null,
    text: "#f2f5ff", "text-soft": "#c1cbe2", "text-muted": "#8997b8",
    accent: "#b8a4ff", "accent-soft": null, gold: null,
    info: "#83b8ff", warning: "#ffd27a", danger: "#ff8eaa", decorative: "#d4b8ff",
    "focus-ring": "#c7b7ff",
  },
  "clean-light": {
    canvas: "#f6f8fc", surface: "#ffffff", "surface-raised": "#ffffff", "surface-sunken": "#f1f5f9",
    border: "#e2e8f0", "border-strong": "#cbd5e1",
    text: "#172033", "text-soft": "#334155", "text-muted": "#5b6b80",
    accent: "#2563eb", "accent-soft": "#dbeafe", gold: "#b8892e",
    info: "#1d4ed8", warning: "#b45309", danger: "#b91c1c", decorative: "#14243d",
    "focus-ring": "#2563eb",
  },
  "emerald-finance": {
    canvas: "#061711", surface: "#0c241b", "surface-raised": "#123428", "surface-sunken": null,
    border: "#245542", "border-strong": null,
    text: "#effff7", "text-soft": "#c3e5d3", "text-muted": "#8ab8a1",
    accent: "#48e0a1", "accent-soft": null, gold: null,
    info: "#82d8e8", warning: "#f2cf77", danger: "#ff9288", decorative: "#9be7cf",
    "focus-ring": "#65f0b5",
  },
  "aurora-modern": {
    canvas: "#0b1025", surface: "#141b36", "surface-raised": "#202747", "surface-sunken": null,
    border: "#3b4774", "border-strong": null,
    text: "#f5f5ff", "text-soft": "#d1d3f0", "text-muted": "#a0a5d0",
    accent: "#67e8f9", "accent-soft": null, gold: null,
    info: "#a5b4fc", warning: "#fcd68b", danger: "#fb9ab8", decorative: "#d8a7ff",
    "focus-ring": "#8ff0ff",
  },
  "gold-luxe": {
    canvas: "#050b16", surface: "#0a1728", "surface-raised": "#102338", "surface-sunken": null,
    border: "#1d3550", "border-strong": null,
    text: "#eef5ff", "text-soft": "#b6c8dc", "text-muted": "#7c92a9",
    accent: "#f4c453", "accent-soft": null, gold: null,
    info: "#6ea8ff", warning: "#f4c453", danger: "#ff8d8d", decorative: "#37b6ff",
    "focus-ring": "#f4c453",
  },
};

/** The shipped default colour of one token for one theme (or null when unset). */
export function themeColorDefault(theme: string, tokenKey: string): string | null {
  if (!isArbitradeThemeId(theme)) return null;
  return THEME_COLOR_DEFAULTS[theme][tokenKey] ?? null;
}

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_HSL_COLOR = /^(rgb|rgba|hsl|hsla)\(\s*[0-9.,%\s/+-]+\)$/i;

/**
 * Validate and normalise a colour value. Fail-closed: anything that is not a hex,
 * rgb()/rgba() or hsl()/hsla() colour is rejected and `null` is returned, so a
 * hand-crafted request can never persist an arbitrary string into a stylesheet.
 */
export function normalizeThemeColorValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.trim().slice(0, MAX_THEME_COLOR_LENGTH);
  if (!cleaned) return null;
  if (HEX_COLOR.test(cleaned)) return cleaned.toLowerCase();
  if (RGB_HSL_COLOR.test(cleaned)) return cleaned.replace(/\s+/g, " ").toLowerCase();
  return null;
}

/** One stored override in the minimal shape the runtime engine needs. */
export type ThemeColorOverrideRule = {
  id: number;
  theme: string;
  scopeType: ThemeColorScopeType;
  /** Token key for token scope; empty string for region scope. */
  tokenKey: string;
  /** Region key for region scope; empty string for token scope (Stage 2). */
  regionKey: string;
  /** Colour slot inside a region; empty string for token scope (Stage 2). */
  slot: string;
  colorValue: string;
  enabled: boolean;
};

/**
 * The stable unique identity of an override: theme + scope + target. Used as the
 * upsert key so saving the same slot twice updates rather than duplicates.
 */
export function themeColorOverrideKey(input: Pick<ThemeColorOverrideRule, "theme" | "scopeType" | "tokenKey" | "regionKey" | "slot">): string {
  return [input.theme, input.scopeType, input.tokenKey, input.regionKey, input.slot].join("|");
}

export type ThemeColorCssOptions = {
  /**
   * The selector each block is anchored to for a given theme. Defaults to the
   * live customer portal of that theme
   * (`:root[data-arb-theme="<theme>"] .customer-portal`). The admin console
   * passes its own preview root so the same engine drives the embedded preview.
   */
  rootSelector?: (theme: string) => string;
};

/**
 * Build the stylesheet text that applies the enabled rules. Pure (no DOM) so it
 * can be unit-tested. Every rule is scoped to the customer portal
 * (`.customer-portal`) so the admin portal is never affected, and to a single
 * theme so switching themes switches the whole colour set.
 *
 * Two layers are emitted per theme:
 *   * token rules   -> `<root>{--arb-color-…:…;}`
 *   * region rules  -> `<root> :is(<selectors>){prop:… !important;}`
 * where `<root>` is the theme's root selector (see {@link ThemeColorCssOptions}).
 * Themes are iterated in canonical order so the output is stable.
 */
export function buildThemeColorCss(rules: readonly ThemeColorOverrideRule[], options: ThemeColorCssOptions = {}): string {
  const rootSelector = options.rootSelector ?? ((theme: string) => `:root[data-arb-theme="${theme}"] .customer-portal`);
  // Token declarations per theme.
  const tokensByTheme = new Map<string, string[]>();
  // Region declarations per theme, then per region, in catalogue order.
  const regionsByTheme = new Map<string, Map<string, string[]>>();

  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (!isArbitradeThemeId(rule.theme)) continue;
    const color = normalizeThemeColorValue(rule.colorValue);
    if (!color) continue;

    if (rule.scopeType === "token") {
      const token = themeColorToken(rule.tokenKey);
      if (!token) continue;
      const declarations = tokensByTheme.get(rule.theme) ?? [];
      declarations.push(`${token.cssVar}:${color}`);
      tokensByTheme.set(rule.theme, declarations);
      continue;
    }

    // Region scope.
    const region = themeColorRegion(rule.regionKey);
    if (!region) continue;
    const slot = themeColorSlot(rule.slot) as { property: string } | null;
    if (!slot || !regionExposesSlot(rule.regionKey, rule.slot)) continue;
    const themeRegions = regionsByTheme.get(rule.theme) ?? new Map<string, string[]>();
    const declarations = themeRegions.get(rule.regionKey) ?? [];
    declarations.push(`${slot.property}:${color} !important`);
    themeRegions.set(rule.regionKey, declarations);
    regionsByTheme.set(rule.theme, themeRegions);
  }

  const blocks: string[] = [];
  for (const theme of ARBITRADE_THEME_IDS) {
    const tokenDeclarations = tokensByTheme.get(theme);
    if (tokenDeclarations?.length) blocks.push(`${rootSelector(theme)}{${tokenDeclarations.join(";")};}`);
    const themeRegions = regionsByTheme.get(theme);
    if (!themeRegions) continue;
    for (const region of THEME_COLOR_REGIONS) {
      const declarations = themeRegions.get(region.id);
      if (!declarations?.length) continue;
      blocks.push(`${rootSelector(theme)} :is(${region.selector}){${declarations.join(";")};}`);
    }
  }
  return blocks.join("\n");
}
