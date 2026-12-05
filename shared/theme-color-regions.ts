// Shared contract for the administrator "Theme Colors" feature, Layer 2: regions.
//
// Layer 1 (shared/theme-color-tokens.ts) lets the administrator recolour a theme's
// semantic tokens. Layer 2 lets them recolour named REGIONS of the customer
// portal — the header, the sidebar rail, the workspace menu, hero panels, cards,
// metric tiles, tables, forms, buttons, badges and banners — each with colour
// slots (background, text, border, accent).
//
// A region is a stable `id` plus a set of comma-separated selectors that are
// always applied through `:is(...)` and always scoped to
// `:root[data-arb-theme="<theme>"] .customer-portal`, so a region rule can only
// ever affect the customer portal of one theme. The selectors reuse the clusters
// already proven in client/src/customer-theme-overrides.css.
//
// Region rules carry no "shipped default": unlike a token (whose default value is
// declared in theme-system.css and known exactly), a region is a cluster of
// existing elements whose baseline colours come from the shipped theme CSS. So
// "restore" for a region slot simply removes the rule and the shipped CSS applies
// again — nothing is guessed or copied.

/** The colour slots a region can expose. */
export type ThemeColorSlotId = "background" | "text" | "border" | "accent";

export const THEME_COLOR_SLOTS: readonly ThemeColorSlotId[] = ["background", "text", "border", "accent"] as const;

export type ThemeColorSlotDef = {
  id: ThemeColorSlotId;
  label: string;
  /**
   * The CSS declaration this slot writes. `background` paints the box, `color`
   * sets its text, `border-color` its outline, and `accent` scopes the accent
   * custom property to everything inside the region.
   */
  property: string;
  help: string;
};

export const THEME_COLOR_SLOT_DEFS: readonly ThemeColorSlotDef[] = [
  { id: "background", label: "Background", property: "background", help: "The region's own background." },
  { id: "text", label: "Text", property: "color", help: "The region's text colour." },
  { id: "border", label: "Border", property: "border-color", help: "The region's outline." },
  { id: "accent", label: "Accent", property: "--arb-color-accent", help: "Buttons, links and highlights inside the region." },
] as const;

export const THEME_COLOR_SLOT_LABELS: Record<ThemeColorSlotId, string> = {
  background: "Background",
  text: "Text",
  border: "Border",
  accent: "Accent",
};

export type ThemeColorRegionDef = {
  /** Stable key stored in the database and used to build the rule. */
  id: string;
  label: string;
  /** Comma-separated selectors, always applied through `:is(...)`. */
  selector: string;
  /** Which slots this region exposes. */
  slots: readonly ThemeColorSlotId[];
  help?: string;
};

export const THEME_COLOR_REGIONS: readonly ThemeColorRegionDef[] = [
  { id: "page", label: "Page background", selector: ".portal-main", slots: ["background", "text"], help: "The workspace canvas behind the page content." },
  { id: "header", label: "Header", selector: ".portal-header", slots: ["background", "text", "border", "accent"], help: "The top bar with the brand, balance and session controls." },
  { id: "rail", label: "Sidebar / rail", selector: ".portal-rail, .customer-primary-rail, .customer-slide-menu", slots: ["background", "text", "border", "accent"], help: "The customer navigation rail and slide menu." },
  { id: "workspace-menu", label: "Workspace menu", selector: ".customer-top-workspace-menu, .customer-workspace-menu", slots: ["background", "text", "border", "accent"], help: "The workspace category menu and its tiles." },
  { id: "wallet-ribbon", label: "Wallet ribbon", selector: ".customer-balance-ribbon, .customer-balance-card", slots: ["background", "text", "border", "accent"], help: "The wallet balance ribbon and its currency tiles." },
  { id: "hero", label: "Hero panels", selector: ".customer-market-hero, .customer-resource-hero, .customer-welcome-panel, .customer-hero-panel, .customer-console-panel", slots: ["background", "text", "border", "accent"], help: "Large welcome, market and console panels." },
  { id: "cards", label: "Cards & containers", selector: ".customer-panel, .customer-wallet-panel, .customer-ledger-panel, .customer-investment-card, .customer-package-card, .customer-opportunity, .customer-resource-card", slots: ["background", "text", "border", "accent"], help: "Panels, ledger, investment, package and opportunity cards." },
  { id: "metrics", label: "Metric tiles", selector: ".customer-metric-grid > div", slots: ["background", "text", "border", "accent"], help: "The dashboard metric tiles." },
  { id: "tables", label: "Tables", selector: ".customer-table-wrap, .customer-table-card", slots: ["background", "text", "border"], help: "Data tables and their container." },
  { id: "forms", label: "Forms & inputs", selector: "input, select, textarea, [role=\"combobox\"]", slots: ["background", "text", "border"], help: "Text fields, selects and text areas." },
  { id: "primary-buttons", label: "Primary buttons", selector: ".primary-button, .customer-primary-action, .portal-action.primary, .customer-quick-actions button.primary, .customer-balance-actions button.primary", slots: ["background", "text", "border"], help: "The main call-to-action buttons." },
  { id: "nav-buttons", label: "Rail & menu buttons", selector: ".customer-primary-rail nav button, .customer-rail-group button, .customer-rail-logout, .customer-top-workspace-menu button, .customer-workspace-menu button", slots: ["background", "text", "border", "accent"], help: "The individual buttons inside the rail and menus." },
  { id: "badges", label: "Badges & status pills", selector: "[class*=\"customer-\"][class*=\"-badge\"], [class*=\"customer-\"][class*=\"-status\"], .customer-rail-bonus-remaining", slots: ["background", "text", "border"], help: "Status pills, badges and remaining-count chips." },
  { id: "banners", label: "Banners & toasts", selector: ".customer-live-banner, .test-mode-banner, .trade-progress-banner, .customer-toast, .customer-protected-note", slots: ["background", "text", "border", "accent"], help: "Live banners, test-mode notices, toasts and protected notes." },
] as const;

const REGION_BY_ID = new Map(THEME_COLOR_REGIONS.map((region) => [region.id, region]));
const SLOT_BY_ID = new Map(THEME_COLOR_SLOT_DEFS.map((slot) => [slot.id, slot]));

export function isThemeColorRegionId(value: unknown): value is string {
  return typeof value === "string" && REGION_BY_ID.has(value);
}

export function themeColorRegion(id: string): ThemeColorRegionDef | null {
  return REGION_BY_ID.get(id) ?? null;
}

export function isThemeColorSlotId(value: unknown): value is ThemeColorSlotId {
  return typeof value === "string" && SLOT_BY_ID.has(value as ThemeColorSlotId);
}

export function themeColorSlot(id: string): ThemeColorSlotDef | null {
  return SLOT_BY_ID.get(id as ThemeColorSlotId) ?? null;
}

/** True only when the slot is a valid slot AND belongs to the region. */
export function regionExposesSlot(regionId: string, slotId: string): boolean {
  const region = REGION_BY_ID.get(regionId);
  if (!region) return false;
  return region.slots.includes(slotId as ThemeColorSlotId);
}
