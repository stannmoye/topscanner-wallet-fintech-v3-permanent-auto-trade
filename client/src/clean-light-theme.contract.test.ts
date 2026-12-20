import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Clean Light is a hand-authored *sibling* of the Gold Luxe reference design:
// it shares Gold Luxe's structure, 20-feature suite, responsive/mobile
// composition and hero artwork, but repaints every surface with its own
// light "white / black / silver / champagne" palette instead of navy + gold.
// Unlike the generated Aurora/Emerald recolour twins, its light look cannot be
// produced by a hue rotation, so this contract locks the *structural* parity
// between the two themes and the intended palette divergence.
const overrides = readFileSync(new URL("./customer-theme-overrides.css", import.meta.url), "utf8");
const cleanLight = readFileSync(new URL("./clean-light-theme.css", import.meta.url), "utf8");
const entry = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");

describe("Clean Light — Gold Luxe parity", () => {
  it("ships a dedicated Clean Light light-theme sheet", () => {
    expect(cleanLight).not.toBe("");
    expect(cleanLight).toContain(':root[data-arb-theme="clean-light"]');
    // The cool near-white page canvas and pure-white surfaces.
    expect(cleanLight).toContain("#f7f8fa");
    expect(cleanLight).toContain("#ffffff");
    // Every rule is scoped to the Clean Light theme.
    const guards = cleanLight.match(/\[data-arb-theme="[^"]+"\]/g) ?? [];
    expect(guards.length).toBeGreaterThan(0);
    for (const guard of guards) expect(guard).toBe('[data-arb-theme="clean-light"]');
  });

  it("loads the base sheet for every route and keeps customer overrides in the customer-only block", () => {
    expect(entry).toContain('import "./clean-light-theme.css"');
    const customerBlock = entry.slice(entry.indexOf('startsWith("/customer")'));
    expect(customerBlock).toContain('await import("./customer-theme-overrides.css")');
    expect(customerBlock).toContain('await import("./gold-luxe-theme.css")');
  });

  it("mirrors feature 01 — editorial page rhythm — at the same frame width", () => {
    // Gold: gold-luxe … .portal-page { … max-width: 1440px } and a paired
    // Clean Light rule with the identical geometry.
    expect(overrides).toContain(':is(:root[data-arb-theme="clean-light"],:root[data-arb-theme="original"],:root[data-arb-theme="midnight-premium"]) body .customer-portal .portal-page{');
    expect(overrides).toContain("max-width: 1440px !important;");
    expect(overrides).toContain("padding-inline: clamp(15px,2.3vw,34px) !important}");
  });

  it("mirrors feature 18 — responsive metric grids and touch targets", () => {
    expect(overrides).toContain("min-height: 46px !important}");
    expect(overrides).toContain("grid-template-columns: repeat(2,minmax(0,1fr)) !important}");
  });

  it("shares the mobile structure-parity composition with Gold Luxe", () => {
    const grouped = ':is(:root[data-arb-theme="gold-luxe"],:root[data-arb-theme="clean-light"],:root[data-arb-theme="original"],:root[data-arb-theme="midnight-premium"])[data-arb-theme] body .customer-portal';
    expect(overrides).toContain(grouped + " .customer-workspace-categories {");
    expect(overrides).toContain(grouped + " .customer-metric-grid {");
    // Three compact workspace tiles per row on phones (as in the reference).
    expect(overrides).toContain("grid-template-columns: repeat(3,minmax(0,1fr)) !important;");
    expect(overrides).toContain("grid-template-columns: repeat(2,minmax(0,1fr)) !important;");
  });

  it("renders the Gold Luxe bull, candlestick and globe artwork on Clean Light", () => {
    // Shared, not-theme-gated artwork block: applies to every theme.
    const shared = ':root[data-arb-theme][data-arb-theme] body .customer-portal .customer-market-hero::after';
    expect(overrides).toContain(shared);
    expect(overrides).toContain("transform: scaleX(-1) !important;");
    expect(overrides).toContain("url(/gold-bull.png)");
    expect(overrides).toContain("url(/gold-market-candlesticks.svg)");
    expect(overrides).toContain("url(/gold-globe.svg)");
    // Clean Light re-paints the same gold artwork with a light scrim so its
    // dark hero copy stays legible on the white hero card.
    expect(overrides).toContain(':root[data-arb-theme="clean-light"][data-arb-theme] body .customer-portal .customer-market-hero::after {');
    expect(overrides).toContain(':root[data-arb-theme="clean-light"][data-arb-theme] body .customer-portal .customer-market-hero::before {');
  });

  it("keeps the dark-optimised welcome-hero copy treatment off Clean Light", () => {
    expect(overrides).toContain(':root[data-arb-theme][data-arb-theme]:not([data-arb-theme="clean-light"]) body .customer-portal .customer-market-hero .customer-hero-copy');
  });

  it("matches Gold Luxe's rail / promo-code geometry without its gold paint", () => {
    // Geometry (padding, radius, border) is paired; the metallic-gold fill is
    // intentionally gold-only.
    expect(overrides).toContain(':is(:root[data-arb-theme="clean-light"],:root[data-arb-theme="original"],:root[data-arb-theme="midnight-premium"])[data-arb-theme] .customer-portal .customer-primary-rail .customer-rail-bonus-manual{');
    expect(overrides).toContain(':is(:root[data-arb-theme="clean-light"],:root[data-arb-theme="original"],:root[data-arb-theme="midnight-premium"])[data-arb-theme] .customer-portal .customer-rail-bonus-manual{border-width:1px !important;border-style:solid !important}');
    expect(overrides).toContain("border-radius:12px!important}");
  });

  it("styles text selection like Gold Luxe, in its own black-on-white palette", () => {
    expect(overrides).toContain(':root[data-arb-theme="clean-light"] body .customer-portal ::selection {');
    expect(overrides).toContain("color: #ffffff;\n  background: #20252e;");
  });

  it("uses its own light palette with no Gold paint bleed", () => {
    // The gold accent and the gold token family must never appear in the light sheet.
    expect(cleanLight).not.toContain("#ffc329");
    expect(cleanLight).not.toContain("--gl-gold");
    // Its own motion system, not Gold Luxe's animation names.
    expect(cleanLight).toContain("@keyframes cleanLightRiseIn");
    expect(cleanLight).not.toContain("@keyframes gl-section-arrive");
  });
});
