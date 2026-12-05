import { describe, expect, it } from "vitest";
import {
  ARBITRADE_THEME_IDS,
  MAX_THEME_COLOR_LENGTH,
  THEME_COLOR_TOKENS,
  buildThemeColorCss,
  isArbitradeThemeId,
  isThemeColorTokenKey,
  normalizeThemeColorValue,
  themeColorDefault,
  themeColorOverrideKey,
  type ThemeColorOverrideRule,
} from "@shared/theme-color-tokens";

const rule = (overrides: Partial<ThemeColorOverrideRule> = {}): ThemeColorOverrideRule => ({
  id: 1,
  theme: "original",
  scopeType: "token",
  tokenKey: "canvas",
  regionKey: "",
  slot: "",
  colorValue: "#123456",
  enabled: true,
  ...overrides,
});

describe("normalizeThemeColorValue", () => {
  it("accepts and lower-cases hex colours of every length", () => {
    expect(normalizeThemeColorValue("#ABC")).toBe("#abc");
    expect(normalizeThemeColorValue("#AABBCC")).toBe("#aabbcc");
    expect(normalizeThemeColorValue("#AABBCCDD")).toBe("#aabbccdd");
  });

  it("accepts rgb/rgba/hsl/hsla and collapses whitespace", () => {
    expect(normalizeThemeColorValue("rgb(1, 2, 3)")).toBe("rgb(1, 2, 3)");
    expect(normalizeThemeColorValue("RGBA(1,2,3,0.5)")).toBe("rgba(1,2,3,0.5)");
    expect(normalizeThemeColorValue("hsl(120, 50%, 40%)")).toBe("hsl(120, 50%, 40%)");
  });

  it("fails closed for junk, empty and non-string values", () => {
    expect(normalizeThemeColorValue("red")).toBeNull();
    expect(normalizeThemeColorValue("javascript:alert(1)")).toBeNull();
    expect(normalizeThemeColorValue("  ")).toBeNull();
    expect(normalizeThemeColorValue(123)).toBeNull();
    expect(normalizeThemeColorValue(null)).toBeNull();
  });

  it("caps the length before validating", () => {
    const padded = `#${"f".repeat(MAX_THEME_COLOR_LENGTH + 20)}`;
    expect(normalizeThemeColorValue(padded)).toBeNull();
  });
});

describe("theme registry", () => {
  it("recognises every shipped theme and token", () => {
    for (const theme of ARBITRADE_THEME_IDS) {
      expect(isArbitradeThemeId(theme)).toBe(true);
      expect(themeColorDefault(theme, "canvas")).not.toBeUndefined();
    }
    expect(isArbitradeThemeId("not-a-theme")).toBe(false);
    expect(isThemeColorTokenKey(THEME_COLOR_TOKENS[0].key)).toBe(true);
    expect(isThemeColorTokenKey("not-a-token")).toBe(false);
  });

  it("returns null defaults for unknown theme or token", () => {
    expect(themeColorDefault("not-a-theme", "canvas")).toBeNull();
    expect(themeColorDefault("original", "not-a-token")).toBeNull();
  });

  it("builds a stable identity key", () => {
    expect(themeColorOverrideKey({ theme: "original", scopeType: "token", tokenKey: "canvas", regionKey: "", slot: "" })).toBe("original|token|canvas||");
  });
});

describe("buildThemeColorCss", () => {
  it("scopes a token rule to its theme and the customer portal", () => {
    const css = buildThemeColorCss([rule()]);
    expect(css).toBe(':root[data-arb-theme="original"] .customer-portal{--arb-color-canvas:#123456;}');
    expect(css).toContain(".customer-portal");
  });

  it("keeps each theme's colours in a separate block", () => {
    const css = buildThemeColorCss([
      rule({ id: 1, theme: "original", colorValue: "#111111" }),
      rule({ id: 2, theme: "clean-light", tokenKey: "canvas", colorValue: "#222222" }),
    ]);
    expect(css).toContain(':root[data-arb-theme="original"] .customer-portal{--arb-color-canvas:#111111;}');
    expect(css).toContain(':root[data-arb-theme="clean-light"] .customer-portal{--arb-color-canvas:#222222;}');
  });

  it("emits themes in canonical order regardless of input order", () => {
    const css = buildThemeColorCss([
      rule({ id: 1, theme: "gold-luxe", colorValue: "#aaaaaa" }),
      rule({ id: 2, theme: "original", colorValue: "#bbbbbb" }),
    ]);
    expect(css.indexOf("original")).toBeLessThan(css.indexOf("gold-luxe"));
  });

  it("skips disabled rules, unknown themes, unknown tokens and invalid colours", () => {
    const css = buildThemeColorCss([
      rule({ id: 1, enabled: false }),
      rule({ id: 2, theme: "not-a-theme" }),
      rule({ id: 3, tokenKey: "not-a-token" }),
      rule({ id: 4, colorValue: "red" }),
    ]);
    expect(css).toBe("");
  });

  it("emits a region rule scoped to its theme, the customer portal and the region selector", () => {
    const css = buildThemeColorCss([rule({ scopeType: "region", tokenKey: "", regionKey: "rail", slot: "text" })]);
    expect(css).toBe(':root[data-arb-theme="original"] .customer-portal :is(.portal-rail, .customer-primary-rail, .customer-slide-menu){color:#123456 !important;}');
  });

  it("writes the right property for each region slot", () => {
    const css = buildThemeColorCss([
      rule({ id: 1, scopeType: "region", tokenKey: "", regionKey: "page", slot: "background", colorValue: "#101010" }),
      rule({ id: 2, scopeType: "region", tokenKey: "", regionKey: "page", slot: "text", colorValue: "#f0f0f0" }),
      rule({ id: 3, scopeType: "region", tokenKey: "", regionKey: "header", slot: "border", colorValue: "#202020" }),
      rule({ id: 4, scopeType: "region", tokenKey: "", regionKey: "header", slot: "accent", colorValue: "#303030" }),
    ]);
    expect(css).toContain(":is(.portal-main){background:#101010 !important;color:#f0f0f0 !important;}");
    expect(css).toContain(":is(.portal-header){border-color:#202020 !important;--arb-color-accent:#303030 !important;}");
  });

  it("keeps region colours separate per theme (no bleed)", () => {
    const css = buildThemeColorCss([
      rule({ id: 1, theme: "original", scopeType: "region", tokenKey: "", regionKey: "header", slot: "background", colorValue: "#111111" }),
      rule({ id: 2, theme: "clean-light", scopeType: "region", tokenKey: "", regionKey: "header", slot: "background", colorValue: "#ffffff" }),
    ]);
    expect(css).toContain(':root[data-arb-theme="original"] .customer-portal :is(.portal-header){background:#111111 !important;}');
    expect(css).toContain(':root[data-arb-theme="clean-light"] .customer-portal :is(.portal-header){background:#ffffff !important;}');
  });

  it("skips region rules for an unknown region, an unknown slot or a slot the region does not expose", () => {
    const css = buildThemeColorCss([
      rule({ id: 1, scopeType: "region", tokenKey: "", regionKey: "not-a-region", slot: "text" }),
      rule({ id: 2, scopeType: "region", tokenKey: "", regionKey: "header", slot: "not-a-slot" }),
      // "forms" exposes background/text/border but not accent.
      rule({ id: 3, scopeType: "region", tokenKey: "", regionKey: "forms", slot: "accent" }),
    ]);
    expect(css).toBe("");
  });

  it("honours a custom root selector so the admin preview reuses the engine", () => {
    const css = buildThemeColorCss(
      [
        rule({ id: 1, tokenKey: "text", colorValue: "#abcdef" }),
        rule({ id: 2, scopeType: "region", tokenKey: "", regionKey: "header", slot: "background", colorValue: "#101010" }),
      ],
      { rootSelector: () => "#preview-root .customer-portal" },
    );
    expect(css).toContain("#preview-root .customer-portal{--arb-color-text:#abcdef;}");
    expect(css).toContain("#preview-root .customer-portal :is(.portal-header){background:#101010 !important;}");
    expect(css).not.toContain(":root[data-arb-theme");
  });

  it("never lets one theme's colour appear under another theme's scope", () => {
    const css = buildThemeColorCss([
      rule({ id: 1, theme: "original", tokenKey: "canvas", colorValue: "#aa0000" }),
      rule({ id: 2, theme: "original", scopeType: "region", tokenKey: "", regionKey: "header", slot: "background", colorValue: "#aa1000" }),
      rule({ id: 3, theme: "gold-luxe", tokenKey: "canvas", colorValue: "#00bb00" }),
      rule({ id: 4, theme: "gold-luxe", scopeType: "region", tokenKey: "", regionKey: "header", slot: "background", colorValue: "#00bb10" }),
    ]);
    // Split into per-theme blocks and confirm each contains only its own colours.
    const originalBlock = css.slice(css.indexOf(':root[data-arb-theme="original"]'), css.indexOf(':root[data-arb-theme="gold-luxe"]'));
    const goldBlock = css.slice(css.indexOf(':root[data-arb-theme="gold-luxe"]'));
    expect(originalBlock).toContain("#aa0000");
    expect(originalBlock).toContain("#aa1000");
    expect(originalBlock).not.toContain("#00bb00");
    expect(originalBlock).not.toContain("#00bb10");
    expect(goldBlock).toContain("#00bb00");
    expect(goldBlock).toContain("#00bb10");
    expect(goldBlock).not.toContain("#aa0000");
    expect(goldBlock).not.toContain("#aa1000");
  });
});
