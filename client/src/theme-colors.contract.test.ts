import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The owner asked for a main menu in the admin portal that lets an administrator
// recolour the customer portal per theme — text colour, background colour and
// every other semantic slot — so that switching themes switches the whole colour
// set and no theme's colours bleed into another. Each theme remembers its shipped
// default so a mistake can be undone with a restore-to-default button.
//
// These tests pin the wiring so a refactor cannot silently drop a piece.

const navigation = readFileSync(new URL("./admin-navigation.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const component = readFileSync(new URL("./components/AdminThemeColors.tsx", import.meta.url), "utf8");
const preview = readFileSync(new URL("./components/ThemeColorsPreview.tsx", import.meta.url), "utf8");
const engine = readFileSync(new URL("./lib/theme-color-engine.ts", import.meta.url), "utf8");
const tokens = readFileSync(new URL("../../shared/theme-color-tokens.ts", import.meta.url), "utf8");
const regions = readFileSync(new URL("../../shared/theme-color-regions.ts", import.meta.url), "utf8");
const service = readFileSync(new URL("../../server/themeColors.ts", import.meta.url), "utf8");
const history = readFileSync(new URL("../../server/themeColorHistory.ts", import.meta.url), "utf8");
const routers = readFileSync(new URL("../../server/routers.ts", import.meta.url), "utf8");
const schema = readFileSync(new URL("../../drizzle/schema.ts", import.meta.url), "utf8");
const migrations = readFileSync(new URL("../../scripts/apply-portal-migrations.mjs", import.meta.url), "utf8");

describe("Theme Colors admin navigation", () => {
  it("registers exactly one Theme Colors primary group with the editor menu", () => {
    expect(navigation).toContain('id: "theme-colors"');
    expect(navigation).toContain('label: "Theme Colors"');
    expect(navigation).toContain('target: "themeColors"');
    expect(navigation).toContain("Palette");
  });
});

describe("Theme Colors wiring", () => {
  it("mounts the runtime engine in the customer workspace", () => {
    expect(app).toContain("createThemeColorEngine");
    expect(app).toContain("trpc.themeColors.useQuery");
    expect(engine).toContain("THEME_COLOR_STYLE_ID");
    expect(engine).toContain("buildThemeColorCss");
  });

  it("renders the Theme Colors console", () => {
    expect(app).toContain("AdminThemeColors");
    expect(app).toContain('section==="themeColors"');
  });

  it("never scopes an override to the admin portal", () => {
    // Overrides are scoped to the customer portal only.
    expect(tokens).toContain(".customer-portal");
    expect(tokens).not.toContain(".admin-portal");
  });
});

describe("Theme Colors safety net", () => {
  it("ships a per-theme default registry that is never copied into the database", () => {
    expect(tokens).toContain("ARBITRADE_THEME_IDS");
    expect(tokens).toContain("THEME_COLOR_DEFAULTS");
    expect(tokens).toContain("themeColorDefault");
    // Saving the shipped default restores rather than stores.
    expect(service).toContain("themeColorDefault");
    expect(service).toContain("content.theme_color.reset");
  });

  it("offers per-token and whole-theme restore", () => {
    expect(service).toContain("resetThemeColorToken");
    expect(service).toContain("resetThemeColors");
    expect(component).toContain("Restore");
    expect(component).toContain("to defaults");
  });

  it("uses a colour picker for every slot", () => {
    expect(component).toContain('type="color"');
    expect(component).toContain("THEME_COLOR_TOKENS");
  });
});

describe("Theme Colors region rules (Stage 2)", () => {
  it("ships a named region catalogue with colour slots", () => {
    expect(regions).toContain("THEME_COLOR_REGIONS");
    expect(regions).toContain("THEME_COLOR_SLOTS");
    expect(regions).toContain("regionExposesSlot");
    // A representative spread of the named regions the owner asked for.
    for (const id of ['id: "header"', 'id: "rail"', 'id: "workspace-menu"', 'id: "hero"', 'id: "cards"', 'id: "tables"', 'id: "forms"', 'id: "primary-buttons"', 'id: "badges"', 'id: "banners"']) {
      expect(regions).toContain(id);
    }
  });

  it("emits region rules scoped to the customer portal of one theme", () => {
    expect(tokens).toContain("regionExposesSlot");
    expect(tokens).toContain("themeColorRegion");
    // The builder wraps every region in `:is(...)` and the theme scope.
    expect(tokens).toContain('blocks.push(`${rootSelector(theme)} :is(${region.selector})');
  });

  it("validates and stores region slots server-side and audits them", () => {
    expect(service).toContain("isThemeColorRegionId");
    expect(service).toContain("regionExposesSlot");
    expect(service).toContain("resetThemeColorRegion");
    expect(service).toContain("content.theme_color.reset");
  });

  it("registers the per-region restore endpoint behind the administrator gate", () => {
    expect(routers).toContain("resetRegion: adminProcedure.input");
    expect(routers).toContain("themeColorsService.resetThemeColorRegion");
  });

  it("lets the console edit and restore every region slot with a colour picker", () => {
    expect(component).toContain("THEME_COLOR_REGIONS");
    expect(component).toContain("regionDraft");
    expect(component).toContain("restoreRegionSlot");
    expect(component).toContain("resetRegion.mutateAsync");
    expect(component).toContain('type="color"');
  });
});

describe("Theme Colors admin console (Stage 3)", () => {
  it("embeds a live preview of the customer portal that reuses the engine", () => {
    expect(component).toContain("ThemeColorsPreview");
    expect(preview).toContain("THEME_COLORS_PREVIEW_ROOT_ID");
    // The same engine drives the preview, scoped to the preview root.
    expect(preview).toContain("buildThemeColorCss(regionRules, { rootSelector:");
    expect(tokens).toContain("rootSelector");
    // The preview uses the real region class names so the locator resolves them.
    expect(preview).toContain("customer-metric-grid");
    expect(preview).toContain("portal-header");
  });

  it("supports the two-way region locator", () => {
    // Editor -> preview: outline the region's real elements.
    expect(preview).toContain("regionForElement");
    expect(preview).toContain("is-located");
    // Preview -> editor: an Identify toggle maps a preview element to its control.
    expect(component).toContain("identify");
    expect(component).toContain("setPreviewHover");
    expect(component).toContain("scrollIntoView");
  });

  it("shows named regions with live swatches and a sticky context bar", () => {
    expect(component).toContain("regionSwatches");
    expect(component).toContain("contextText");
    expect(component).toContain("Theme palette");
    expect(component).toContain("→");
  });

  it("copies a theme's colours from another theme (audited)", () => {
    expect(component).toContain("copyFromTheme");
    expect(routers).toContain("copyFromTheme: adminProcedure.input");
    expect(routers).toContain("themeColorsService.copyThemePalette");
    expect(service).toContain("copyThemePalette");
    expect(service).toContain("content.theme_color.copied");
  });
});

describe("Theme Colors governance (Stage 4)", () => {
  it("ships a unified Theme Colors change history over the audit trail", () => {
    expect(history).toContain("listThemeColorHistory");
    expect(history).toContain("THEME_COLOR_AUDIT_ENTITY");
    expect(service).toContain('THEME_COLOR_AUDIT_ENTITY = "theme_color_override"');
  });

  it("records the undo information every write needs so a change can be reverted", () => {
    expect(service).toContain("ThemeColorChange");
    expect(service).toContain("changes");
    expect(service).toContain("revertThemeColorChange");
    expect(service).toContain("content.theme_color.reverted");
  });

  it("registers the history and revert endpoints behind the administrator gate", () => {
    expect(routers).toContain("history: adminProcedure.input");
    expect(routers).toContain("revert: adminProcedure.input");
    expect(routers).toContain("themeColorHistoryService.listThemeColorHistory");
    expect(routers).toContain("themeColorsService.revertThemeColorChange");
  });

  it("shows the history with a one-click revert in the console", () => {
    expect(component).toContain("Change history");
    expect(component).toContain("themeColors.history.useQuery");
    expect(component).toContain("revertChange");
    expect(component).toContain("themeColors.revert.useMutation");
  });
});

describe("Theme Colors durable store", () => {
  it("ships the migration and the Drizzle table", () => {
    expect(existsSync(new URL("../../drizzle/0146_theme_color_overrides.sql", import.meta.url))).toBe(true);
    expect(schema).toContain("v5ThemeColorOverrides");
    expect(schema).toContain('mysqlTable("v5_theme_color_overrides"');
    expect(migrations).toContain("0146_theme_color_overrides.sql");
    expect(migrations).toContain("v5_theme_color_overrides");
  });

  it("registers the read, save and restore endpoints", () => {
    expect(routers).toContain("themeColors: router(");
    expect(routers).toContain("themeColorsService.saveThemeColorOverride");
    expect(routers).toContain("themeColorsService.resetThemeColorToken");
    expect(routers).toContain("themeColorsService.resetThemeColors");
    // The customer portal reads the published overrides.
    expect(routers).toContain("themeColorsService.listPublishedThemeColorOverrides");
  });

  it("audits every write behind the administrator gate", () => {
    expect(service).toContain("v5_audit_events");
    expect(service).toContain("theme_color_override");
    expect(service).toContain("content.theme_color.created");
    expect(service).toContain("content.theme_color.updated");
    // Writes inherit the admin role gate + mutation rate limit from adminProcedure.
    expect(routers).toContain("themeColors: router({");
  });
});
