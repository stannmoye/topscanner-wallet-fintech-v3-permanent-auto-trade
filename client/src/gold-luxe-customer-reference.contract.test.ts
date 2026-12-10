import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const customerOverrides = readFileSync(new URL("./customer-theme-overrides.css", import.meta.url), "utf8");
const goldTheme = readFileSync(new URL("./gold-luxe-theme.css", import.meta.url), "utf8");
const entry = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
const marker = "GOLD LUXE — FINAL CUSTOMER REFERENCE PAINT LAYER (2026-12-09)";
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
const markerIndex = customerOverrides.indexOf(marker);
const finalLayer = markerIndex >= 0 ? customerOverrides.slice(markerIndex) : "";
const designMarker = "GOLD LUXE DESIGN ENHANCEMENT SUITE — 20 CUSTOMER UI FEATURES";
const designIndex = finalLayer.indexOf(designMarker);
const designLayer = designIndex >= 0 ? finalLayer.slice(designIndex) : "";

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

  it("keeps the compact desktop trade-record strip readable on navy", () => {
    const compactHeader = finalLayer.slice(finalLayer.lastIndexOf("GOLD LUXE — COMPACT HEADER TRADE-RECORD CONTRAST"));
    expect(compactHeader).toContain(".customer-daily-offer-record--header");
    expect(compactHeader).toContain("background: linear-gradient(145deg,#0b2036 0%,#061527 62%,#020b16 100%) !important");
    expect(compactHeader).toContain("color: #cbd6e4 !important");
    expect(compactHeader).toContain("color: #fffdf5 !important");
    expect(compactHeader).toContain("color: #ffe17b !important");
    expect(compactHeader).not.toMatch(/admin-portal|admin-mining|admin-rail/);
  });

  it("keeps the Gold hero bull visible, right-aligned and mirrored to face left on mobile", () => {
    const responsiveHero = finalLayer.slice(finalLayer.lastIndexOf("GOLD LUXE — RESPONSIVE HERO ART COMPOSITION"));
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
      expect(finalLayer, "missing customer Gold coverage for " + selector).toContain(selector);
    }
  });

  it("implements the 20-feature customer-only design enhancement suite", () => {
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
    expect(designLayer).toContain("@keyframes gl-section-arrive");
    expect(designLayer).toContain("prefers-reduced-motion: reduce");
    expect(designLayer).not.toContain("<script");
    expect(designLayer).not.toContain("fetch(");
  });

  it("keeps every Today Trade Record pill text descendant dark on metallic gold", () => {
    const contrastHotfix = customerOverrides.slice(customerOverrides.indexOf("GOLD LUXE — CUSTOMER TEXT CONTRAST HOTFIX"));
    expect(contrastHotfix).toContain(".customer-daily-offer-record__head .eyebrow");
    expect(contrastHotfix).toContain(".customer-daily-offer-record__head .eyebrow :is(span,strong,b,small,label,em)");
    expect(contrastHotfix).toContain("-webkit-text-fill-color: #171006 !important");
    expect(contrastHotfix).toContain("background: linear-gradient(180deg,#fff2b8");
    const finalPillLock = customerOverrides.slice(customerOverrides.indexOf("GOLD LUXE — FINAL TRADE-RECORD GOLD-PILL DESCENDANT LOCK"));
    expect(finalPillLock).toContain(".customer-daily-offer-record__head .eyebrow");
    expect(finalPillLock).toContain(") * {");
    expect(finalPillLock).toContain("-webkit-text-fill-color: #171006 !important");
    expect(finalPillLock).not.toMatch(/admin-portal|admin-mining|admin-rail/);
    expect(contrastRatio("#171006", "#ffc329")).toBeGreaterThanOrEqual(7);
    expect(finalLayer).toContain(".customer-daily-offer-record__tile strong");
    expect(finalLayer).toContain("color: #fffdf5 !important");
  });

  it("renders actual candle bodies and wicks behind the existing bull artwork", () => {
    expect(finalLayer).toContain("data:image/svg+xml");
    expect(finalLayer).toContain("url(/gold-market-candlesticks.svg)");
    expect(finalLayer).toContain("url(/gold-globe.svg)");
    expect(finalLayer).toContain("GOLD LUXE — FINAL REFERENCE GLOBE LAYER");
    expect(finalLayer).toContain("background-size: 100% 100%, 100% 100%, 100% 100% !important");
    expect(finalLayer).toContain("%3Cline");
    expect(finalLayer).toContain("%3Crect");
    expect(finalLayer).toContain(".customer-market-hero::before");
    expect(finalLayer).toContain("background: url(/gold-bull.png) right center / contain no-repeat");
    expect(finalLayer).toContain("transform: none !important");
    expect(customerOverrides).toContain("GOLD LUXE — REFERENCE BULL ORIENTATION CORRECTION");
    expect(customerOverrides).toContain("transform: scaleX(-1) !important");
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

  it("keeps inherited Gold customer KYC and mining controls readable", () => {
    const contrastMarker = "GOLD LUXE — CROSS-DESK CONTRAST SAFETY";
    const contrastIndex = finalLayer.indexOf(contrastMarker);
    const contrastLayer = contrastIndex >= 0 ? finalLayer.slice(contrastIndex) : "";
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
      expect(contrastLayer, "missing Gold contrast override for " + selector).toContain(selector);
    }
    expect(contrastLayer).toContain("color: #171006 !important");
    expect(contrastLayer).toContain("color: #f2fff8 !important");
    expect(contrastLayer).not.toMatch(/admin-portal|admin-mining|admin-rail/);
  });


  it("audits nested text across Gold badges, actions, tables and customer forms", () => {
    const secondPassIndex = customerOverrides.indexOf("GOLD LUXE — SECOND-PASS CUSTOMER CONTRAST AUDIT");
    const secondPass = secondPassIndex >= 0 ? customerOverrides.slice(secondPassIndex) : "";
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
    expect(contrastRatio("#171006", "#ffc329")).toBeGreaterThanOrEqual(7);
    expect(contrastRatio("#ffe17b", "#071827")).toBeGreaterThanOrEqual(7);
    expect(contrastRatio("#ff9b95", "#071827")).toBeGreaterThanOrEqual(7);
  });

  it("keeps the Gold customer stylesheet parseable and the workspace strip responsive", () => {
    expect(customerOverrides).not.toMatch(/GOLD LUXE — SECOND-PASS CUSTOMER CONTRAST AUDIT\s*\/\*/);
    expect(customerOverrides.match(/\/\*/g)?.length ?? 0).toBe(customerOverrides.match(/\*\//g)?.length ?? 0);
    const workspaceIndex = customerOverrides.indexOf("GOLD LUXE — CUSTOMER WORKSPACE RESPONSIVE COMPOSITION PASS");
    const workspaceLayer = workspaceIndex >= 0 ? customerOverrides.slice(workspaceIndex) : "";
    expect(workspaceLayer).not.toBe("");
    expect(workspaceLayer).toContain("grid-template-columns: repeat(4,minmax(0,1fr))");
    expect(workspaceLayer).toContain("@media (max-width: 900px)");
    expect(workspaceLayer).toContain("grid-template-columns: repeat(3,minmax(0,1fr))");
    expect(workspaceLayer).toContain("@media (max-width: 620px)");
    expect(workspaceLayer).toContain("grid-template-columns: repeat(2,minmax(0,1fr))");
    expect(workspaceLayer).toContain("prefers-reduced-motion");
    expect(workspaceLayer).not.toMatch(/admin-portal|admin-mining|admin-rail/);
  });

  it("meets strong contrast ratios for Gold customer action and surface pairings", () => {
    expect(contrastRatio("#171006", "#ffc329")).toBeGreaterThanOrEqual(7);
    expect(contrastRatio("#171006", "#ffe17b")).toBeGreaterThanOrEqual(7);
    expect(contrastRatio("#f5f8ff", "#061527")).toBeGreaterThanOrEqual(7);
    expect(contrastRatio("#f2fff8", "#0c6248")).toBeGreaterThanOrEqual(7);
    expect(contrastRatio("#edf4fc", "#102841")).toBeGreaterThanOrEqual(7);
  });

});
