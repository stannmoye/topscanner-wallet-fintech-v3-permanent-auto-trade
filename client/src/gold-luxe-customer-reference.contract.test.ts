import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const customerOverrides = readFileSync(new URL("./customer-theme-overrides.css", import.meta.url), "utf8");
const goldTheme = readFileSync(new URL("./gold-luxe-theme.css", import.meta.url), "utf8");
const entry = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
const marker = "GOLD LUXE — FINAL CUSTOMER REFERENCE PAINT LAYER (2026-12-09)";
const markerIndex = customerOverrides.indexOf(marker);
const finalLayer = markerIndex >= 0 ? customerOverrides.slice(markerIndex) : "";

describe("Gold Luxe customer reference paint layer", () => {
  it("loads the Gold Luxe base and customer-only final styling layer", () => {
    expect(entry).toContain('await import("./gold-luxe-theme.css")');
    expect(entry).toContain('await import("./customer-theme-overrides.css")');
    expect(finalLayer).not.toBe("");
    expect(finalLayer).toContain(':root[data-arb-theme="gold-luxe"][data-arb-theme] .customer-portal');
  });

  it("keeps every final override inside the customer portal and away from admin", () => {
    expect(finalLayer).toContain(".customer-portal");
    expect(finalLayer).not.toContain(".admin-portal");
    expect(finalLayer).not.toContain(".admin-mining");
    expect(finalLayer).not.toContain(".admin-rail");
  });

  it("keeps the Gold Luxe base stylesheet strictly inside the customer portal", () => {
    expect(goldTheme).not.toMatch(/admin-portal|admin-rail|admin-mining|admin-ops|admin-slide-drawer/);
    expect(goldTheme).toContain(':root[data-arb-theme="gold-luxe"] .customer-portal');
    expect(goldTheme).toContain("url(/gold-bull.png)");
  });

  it("matches the black, midnight-blue and metallic-gold reference palette", () => {
    for (const value of [
      "#000914",
      "#000b19",
      "#061527",
      "#0b2036",
      "#ffc329",
      "#ffd45c",
      "#ffe88a",
      "#102b49",
      "#8f681e",
      "#00c7f2",
      "#20d889",
      "#ff5968",
      "rgba(255, 195, 41",
    ]) {
      expect(finalLayer).toContain(value);
    }
    expect(finalLayer).toContain("background:");
    expect(finalLayer).toContain("box-shadow:");
    expect(finalLayer).toContain("border-color:");
    expect(finalLayer).toContain("--arb-bg: #020916");
    expect(finalLayer).toContain("--arb-surface-2: #0b203a");
    expect(finalLayer).toContain("--arb-danger: #ff5968");
  });

  it("retains the supplied bull artwork in the customer welcome hero", () => {
    expect(goldTheme).toContain("url(/gold-bull.png)");
    expect(finalLayer).toContain("url(/gold-bull.png)");
    expect(finalLayer).toContain(".customer-market-hero::after");
  });

  it("covers customer navigation, financial desks, mining, forms, tables and dialogs", () => {
    for (const selector of [
      ".customer-primary-rail",
      ".customer-workspace-categories",
      ".customer-market-hero",
      ".customer-wallet-panel",
      ".customer-support-card",
      ".cm-dashboard-frame",
      ".lend-page",
      ".tb-desk",
      ".tb-page",
      ".ag-page",
      ".cc-page",
      ".ge-page",
      ".cd-page",
      ".lf-page",
      ".mr-page",
      ".ipr-page",
      "input",
      "textarea",
      "table",
      '[role="dialog"]',
    ]) {
      expect(finalLayer, "missing customer Gold coverage for " + selector).toContain(selector);
    }
  });

  it("does not change layout, geometry, positioning or component structure", () => {
    const css = finalLayer.replace(/\/\*[\s\S]*?\*\//g, "");
    const layoutProperty = /(?:^|[;{])\s*(?:display|position|width|height|min-width|min-height|max-width|max-height|margin|padding|gap|row-gap|column-gap|grid(?:-[a-z-]+)?|flex(?:-[a-z-]+)?|transform|inset|top|right|bottom|left|z-index|content|overflow(?:-[a-z]+)?)\s*:/m;
    expect(css).not.toMatch(layoutProperty);
  });

  it("preserves distinct positive, negative, warning and informational status colours", () => {
    expect(finalLayer).toContain(".positive");
    expect(finalLayer).toContain("#20d889");
    expect(finalLayer).toContain(".negative");
    expect(finalLayer).toContain("#ff8a83");
    expect(finalLayer).toContain(".text-warning");
    expect(finalLayer).toContain(".text-info");
    expect(finalLayer).toContain("#83b8ff");
    expect(finalLayer).toContain(":active");
    expect(finalLayer).toContain("data-variant=\"danger\"");
  });

  it("keeps visible keyboard focus and respects reduced-motion preferences", () => {
    expect(finalLayer).toContain(":focus-visible");
    expect(finalLayer).toContain("prefers-reduced-motion: reduce");
  });
});
