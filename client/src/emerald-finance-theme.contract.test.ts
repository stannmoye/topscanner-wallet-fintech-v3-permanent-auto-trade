import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Emerald Finance is generated as a faithful recolour twin of the Gold Luxe
// reference design layer (scripts/build-theme-twin.py): identical structure,
// layout, feature suite, responsive composition and hero art, with ONLY the
// theme colour changed. This contract mirrors the Gold Luxe reference contract.
const emeraldTheme = readFileSync(new URL("./emerald-finance-theme.css", import.meta.url), "utf8");
const goldTheme = readFileSync(new URL("./gold-luxe-theme.css", import.meta.url), "utf8");
const entry = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
const marker = "GOLD LUXE DESIGN ENHANCEMENT SUITE — 20 CUSTOMER UI FEATURES";
const markerIndex = emeraldTheme.indexOf(marker);
const designLayer = markerIndex >= 0 ? emeraldTheme.slice(markerIndex) : "";

function relativeLuminance(hex: string): number {
  const channels = hex.slice(1).match(/.{2}/g)?.map(value => parseInt(value, 16) / 255) ?? [];
  if (channels.length !== 3) throw new Error("Invalid hex colour: " + hex);
  const linear = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(foreground: string, background: string): number {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

describe("Emerald Finance customer reference paint layer", () => {
  it("loads the customer-only Emerald Finance styling layer", () => {
    expect(entry).toContain('await import("./emerald-finance-theme.css")');
    expect(entry).toContain('await import("./gold-luxe-theme.css")');
    expect(emeraldTheme).not.toBe("");
    expect(emeraldTheme).toContain(':root[data-arb-theme="emerald-finance"][data-arb-theme] .customer-portal');
  });

  it("is scoped to Emerald Finance, inside the customer portal and away from admin and other themes", () => {
    expect(emeraldTheme).toContain(".customer-portal");
    expect(emeraldTheme).not.toContain(".admin-portal");
    expect(emeraldTheme).not.toContain(".admin-mining");
    expect(emeraldTheme).not.toContain(".admin-rail");
    expect(emeraldTheme).not.toContain(".admin-ops");
    expect(emeraldTheme).not.toContain(".admin-slide-drawer");
    // No residual reference to the Gold theme or any other theme.
    expect(emeraldTheme).not.toContain('[data-arb-theme="gold-luxe"]');
    for (const other of ["original", "midnight-premium", "clean-light", "aurora-modern"]) {
      expect(emeraldTheme, "leaked other theme " + other).not.toContain('[data-arb-theme="' + other + '"]');
    }
    // Every theme guard in the sheet names emerald-finance.
    const guards = emeraldTheme.match(/\[data-arb-theme="[^"]+"\]/g) ?? [];
    expect(guards.length).toBeGreaterThan(0);
    for (const guard of guards) expect(guard).toBe('[data-arb-theme="emerald-finance"]');
  });

  it("matches the recoloured emerald-green reference palette over the same midnight-blue base", () => {
    for (const value of [
      // preserved midnight-blue / neutral base
      "#000914",
      "#000b19",
      "#061527",
      "#0b2036",
      "#102b49",
      // recoloured theme colour: gold band rotated to the emerald green band
      "#29ffa6",
      "#5cffbe",
      "#8affd8",
      "#1e8f59",
      // preserved semantic status colours
      "#20d889",
      "#ff5968",
      "#83b8ff",
      "rgba(41,255,166",
    ]) {
      expect(emeraldTheme, "missing palette value " + value).toContain(value);
    }
    expect(emeraldTheme).toContain("background:");
    expect(emeraldTheme).toContain("box-shadow:");
    expect(emeraldTheme).toContain("border-color:");
    expect(emeraldTheme).toContain("--arb-bg: #020916");
    expect(emeraldTheme).toContain("--arb-surface-2: #0b203a");
    expect(emeraldTheme).toContain("--arb-danger: #ff5968");
  });

  it("reuses the same hero artwork as Gold Luxe, recoloured with a hue-rotate filter", () => {
    expect(goldTheme).toContain("url(/gold-bull.png)");
    expect(emeraldTheme).toContain("url(/gold-bull.png)");
    expect(emeraldTheme).toContain(".customer-market-hero::after");
    expect(emeraldTheme).toContain("hue-rotate(112deg)");
  });

  it("keeps the compact desktop trade-record strip readable on navy", () => {
    const compactHeader = emeraldTheme.slice(emeraldTheme.lastIndexOf("GOLD LUXE — COMPACT HEADER TRADE-RECORD CONTRAST"));
    expect(compactHeader).toContain(".customer-daily-offer-record--header");
    expect(compactHeader).toContain("background: linear-gradient(145deg,#0b2036 0%,#061527 62%,#020b16 100%) !important");
    expect(compactHeader).toContain("color: #cbd6e4 !important");
    expect(compactHeader).toContain("color: #f5fffc !important");
    expect(compactHeader).toContain("color: #7bffcf !important");
    expect(compactHeader).not.toMatch(/admin-portal|admin-mining|admin-rail/);
  });

  it("keeps the hero bull visible, right-aligned and mirrored to face left on mobile", () => {
    const responsiveHero = emeraldTheme.slice(emeraldTheme.lastIndexOf("GOLD LUXE — RESPONSIVE HERO ART COMPOSITION"));
    expect(responsiveHero).toContain("@media (max-width: 760px)");
    expect(responsiveHero).toContain("@media (max-width: 420px)");
    expect(responsiveHero).toContain("right: 0 !important");
    expect(responsiveHero).toContain("width: min(58%, 220px) !important");
    expect(responsiveHero).toContain("transform: scaleX(-1) !important");
    expect(responsiveHero).not.toMatch(/admin-portal|admin-mining|admin-rail/);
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
      expect(emeraldTheme, "missing customer Emerald coverage for " + selector).toContain(selector);
    }
  });

  it("implements the same 20-feature customer-only design enhancement suite", () => {
    expect(designLayer).not.toBe("");
    for (const feature of Array.from({ length: 20 }, (_, index) => String(index + 1).padStart(2, "0"))) {
      expect(designLayer, "missing design feature " + feature).toContain("/* " + feature + " —");
    }
    expect(designLayer).toContain(".customer-portal");
    expect(designLayer).not.toContain(".admin-portal");
    expect(designLayer).not.toContain(".admin-mining");
    expect(designLayer).not.toContain(".admin-rail");
  });

  it("allows CSS-only layout and motion polish without changing portal logic", () => {
    expect(designLayer).toContain("grid-template-columns");
    expect(designLayer).toContain("min-height");
    expect(designLayer).toContain("translateY");
    // Keyframes referenced by the retained rules are preserved; unrelated ones
    // (e.g. afSheen) are intentionally not copied into the twin.
    expect(designLayer).toContain("@keyframes gl-section-arrive");
    expect(emeraldTheme).toContain("@keyframes gl-progress-flow");
    expect(emeraldTheme).toContain("@keyframes gl-candle-ambience");
    expect(emeraldTheme).toContain("@keyframes gl-wallet-swipe-hint");
    expect(emeraldTheme).not.toContain("@keyframes afSheen");
    expect(designLayer).toContain("prefers-reduced-motion: reduce");
    expect(designLayer).not.toContain("<script");
    expect(designLayer).not.toContain("fetch(");
  });

  it("keeps every Today Trade Record pill text descendant dark on emerald", () => {
    const contrastHotfix = emeraldTheme.slice(emeraldTheme.indexOf("GOLD LUXE — CUSTOMER TEXT CONTRAST HOTFIX"));
    expect(contrastHotfix).toContain(".customer-daily-offer-record__head .eyebrow");
    expect(contrastHotfix).toContain(".customer-daily-offer-record__head .eyebrow :is(span,strong,b,small,label,em)");
    expect(contrastHotfix).toContain("-webkit-text-fill-color: #06170e !important");
    expect(contrastHotfix).toContain("background: linear-gradient(180deg,#b8ffe9");
    const finalPillLock = emeraldTheme.slice(emeraldTheme.indexOf("GOLD LUXE — FINAL TRADE-RECORD GOLD-PILL DESCENDANT LOCK"));
    expect(finalPillLock).toContain(".customer-daily-offer-record__head .eyebrow");
    expect(finalPillLock).toContain(") * {");
    expect(finalPillLock).toContain("-webkit-text-fill-color: #06170e !important");
    expect(finalPillLock).not.toMatch(/admin-portal|admin-mining|admin-rail/);
    expect(contrastRatio("#06170e", "#29ffa6")).toBeGreaterThanOrEqual(7);
    expect(emeraldTheme).toContain(".customer-daily-offer-record__tile strong");
    expect(emeraldTheme).toContain("color: #f5fffc !important");
  });

  it("renders actual candle bodies and wicks behind the existing bull artwork", () => {
    expect(emeraldTheme).toContain("data:image/svg+xml");
    expect(emeraldTheme).toContain("url(/gold-market-candlesticks.svg)");
    expect(emeraldTheme).toContain("url(/gold-globe.svg)");
    expect(emeraldTheme).toContain("GOLD LUXE — FINAL REFERENCE GLOBE LAYER");
    expect(emeraldTheme).toContain("background-size: 100% 100%, 100% 100%, 100% 100% !important");
    expect(emeraldTheme).toContain("%3Cline");
    expect(emeraldTheme).toContain("%3Crect");
    expect(emeraldTheme).toContain(".customer-market-hero::before");
    expect(emeraldTheme).toContain("background: url(/gold-bull.png) right center / contain no-repeat");
    expect(emeraldTheme).toContain("transform: none !important");
    expect(emeraldTheme).toContain("GOLD LUXE — REFERENCE BULL ORIENTATION CORRECTION");
    expect(emeraldTheme).toContain("transform: scaleX(-1) !important");
  });

  it("preserves distinct positive, negative, warning and informational status colours", () => {
    expect(emeraldTheme).toContain(".positive");
    expect(emeraldTheme).toContain("#20d889");
    expect(emeraldTheme).toContain(".negative");
    expect(emeraldTheme).toContain("#ff8a83");
    expect(emeraldTheme).toContain(".text-warning");
    expect(emeraldTheme).toContain(".text-info");
    expect(emeraldTheme).toContain("#83b8ff");
    expect(emeraldTheme).toContain(":active");
    expect(emeraldTheme).toContain('data-variant="danger"');
  });

  it("keeps visible keyboard focus and respects reduced-motion preferences", () => {
    expect(emeraldTheme).toContain(":focus-visible");
    expect(emeraldTheme).toContain("prefers-reduced-motion: reduce");
  });

  it("keeps inherited customer KYC and mining controls readable", () => {
    const contrastMarker = "GOLD LUXE — CROSS-DESK CONTRAST SAFETY";
    const contrastIndex = emeraldTheme.indexOf(contrastMarker);
    const contrastLayer = contrastIndex >= 0 ? emeraldTheme.slice(contrastIndex) : "";
    expect(contrastLayer).not.toBe("");
    for (const selector of [
      ".kyc-primary-action",
      ".kyc-current-step-number",
      ".kyc-journey-step.complete .kyc-step-number",
      ".kyc-challenge-steps b",
      ".kyc-stepper-step.complete .kyc-stepper-dot",
      ".cm-dashboard-frame",
      ".cm-primary-button",
      ".cm-engine-action",
      ".cm-swap-all-button",
      ".cm-package-card .cm-secondary-button",
    ]) {
      expect(contrastLayer, "missing Emerald contrast override for " + selector).toContain(selector);
    }
    expect(contrastLayer).toContain("color: #06170e !important");
    expect(contrastLayer).toContain("color: #f2fff8 !important");
    expect(contrastLayer).not.toMatch(/admin-portal|admin-mining|admin-rail/);
  });

  it("audits nested text across Emerald badges, actions, tables and customer forms", () => {
    const secondPassIndex = emeraldTheme.indexOf("GOLD LUXE — SECOND-PASS CUSTOMER CONTRAST AUDIT");
    const secondPass = secondPassIndex >= 0 ? emeraldTheme.slice(secondPassIndex) : "";
    expect(secondPass).not.toBe("");
    for (const selector of [
      ".badge-hot,.hot-badge,.badge-warning",
      ".kyc-primary-action,.kyc-success-banner button",
      ".cm-dashboard-frame .cm-primary-button",
      "thead th,th",
      ".field-error,.form-error,.input-error",
      "select option",
      ".positive,.text-positive,.is-positive,.trade-positive,.up",
      ".negative,.text-negative,.is-negative,.trade-negative,.down",
    ]) {
      expect(secondPass, "missing nested contrast audit selector " + selector).toContain(selector);
    }
    expect(secondPass).not.toMatch(/admin-portal|admin-mining|admin-rail/);
    expect(contrastRatio("#06170e", "#29ffa6")).toBeGreaterThanOrEqual(7);
    expect(contrastRatio("#7bffcf", "#071827")).toBeGreaterThanOrEqual(7);
    expect(contrastRatio("#ff9b95", "#071827")).toBeGreaterThanOrEqual(7);
  });

  it("keeps the Emerald customer stylesheet parseable and the workspace strip responsive", () => {
    expect(emeraldTheme.match(/\/\*/g)?.length ?? 0).toBe(emeraldTheme.match(/\*\//g)?.length ?? 0);
    expect(emeraldTheme.match(/\{/g)?.length ?? 0).toBe(emeraldTheme.match(/\}/g)?.length ?? 0);
    const workspaceIndex = emeraldTheme.indexOf("GOLD LUXE — CUSTOMER WORKSPACE RESPONSIVE COMPOSITION PASS");
    const workspaceLayer = workspaceIndex >= 0 ? emeraldTheme.slice(workspaceIndex) : "";
    expect(workspaceLayer).not.toBe("");
    expect(workspaceLayer).toContain("grid-template-columns: repeat(4,minmax(0,1fr))");
    expect(workspaceLayer).toContain("@media (max-width: 900px)");
    expect(workspaceLayer).toContain("grid-template-columns: repeat(3,minmax(0,1fr))");
    expect(workspaceLayer).toContain("@media (max-width: 620px)");
    expect(workspaceLayer).toContain("grid-template-columns: repeat(2,minmax(0,1fr))");
    expect(workspaceLayer).toContain("prefers-reduced-motion");
    expect(workspaceLayer).not.toMatch(/admin-portal|admin-mining|admin-rail/);
  });

  it("meets strong contrast ratios for Emerald customer action and surface pairings", () => {
    expect(contrastRatio("#06170e", "#29ffa6")).toBeGreaterThanOrEqual(7);
    expect(contrastRatio("#06170e", "#7bffcf")).toBeGreaterThanOrEqual(7);
    expect(contrastRatio("#f5f8ff", "#061527")).toBeGreaterThanOrEqual(7);
    expect(contrastRatio("#f2fff8", "#0c6248")).toBeGreaterThanOrEqual(7);
    expect(contrastRatio("#edf4fc", "#102841")).toBeGreaterThanOrEqual(7);
  });
});
