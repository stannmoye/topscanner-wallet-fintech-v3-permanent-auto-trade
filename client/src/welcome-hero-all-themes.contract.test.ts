import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const customerOverrides = readFileSync(new URL("./customer-theme-overrides.css", import.meta.url), "utf8");

const marker = "WELCOME HERO — GOLD LUXE WELCOME-MESSAGE TREATMENT ON EVERY DARK THEME";
const markerIndex = customerOverrides.indexOf(marker);
const layer = markerIndex >= 0 ? customerOverrides.slice(markerIndex) : "";

describe("Welcome hero — Gold Luxe message treatment on every dark theme", () => {
  it("ships as a final, clearly-marked customer layer", () => {
    expect(markerIndex).toBeGreaterThan(-1);
    expect(layer).not.toBe("");
    expect(layer).toContain(".customer-portal");
    expect(layer).toContain(".customer-market-hero");
    expect(layer).toContain(".customer-hero-copy");
  });

  it("keeps the golden bull artwork on every theme", () => {
    // The bull, candlesticks and globe are painted by the earlier
    // not-theme-gated "VISIBLE ON EVERY THEME" block.
    const artworkMarker = "CUSTOMER WELCOME-CONTAINER ARTWORK — VISIBLE ON EVERY THEME";
    const artwork = customerOverrides.slice(customerOverrides.indexOf(artworkMarker), markerIndex);
    expect(artwork).not.toBe("");
    expect(artwork).toContain("url(/gold-bull.png)");
    expect(artwork).toContain(".customer-market-hero::after");
    expect(artwork).not.toMatch(/admin-portal|admin-mining|admin-rail/);
  });

  it("applies the treatment to every dark theme but excludes Clean Light", () => {
    const selector = ':root[data-arb-theme][data-arb-theme]:not([data-arb-theme="clean-light"]) body .customer-portal .customer-market-hero';
    expect(layer).toContain(selector + " .customer-hero-copy");
    expect(layer).toContain(selector + " .customer-hero-copy .eyebrow");
    expect(layer).toContain(selector + " .customer-hero-copy h1");
    expect(layer).toContain(selector + " .customer-hero-copy p");
    // Clean Light must never receive the dark-optimised copy treatment, so every
    // selector in this layer carries the "not Clean Light" guard.
    const copySelectors = layer.match(/:root\[data-arb-theme\]\[data-arb-theme\][^{]*\{/g) ?? [];
    expect(copySelectors.length).toBeGreaterThan(0);
    for (const block of copySelectors) {
      expect(block).toContain(':not([data-arb-theme="clean-light"])');
    }
  });

  it("gives the eyebrow the Gold Luxe gold and the copy a legibility text-shadow", () => {
    expect(layer).toContain("color: #ffc329 !important");
    expect(layer).toContain("-webkit-text-fill-color: #ffc329 !important");
    expect(layer).toContain("text-shadow: 0 2px 13px rgba(2,9,22,.82) !important");
    expect(layer).toContain("text-shadow: 0 2px 12px rgba(2,9,22,.78),0 1px 2px rgba(2,9,22,.7) !important");
  });

  it("pins a solid, non-transparent headline and light body copy over the bull", () => {
    expect(layer).toContain("background: none !important");
    expect(layer).toContain("-webkit-background-clip: border-box !important");
    expect(layer).toContain("-webkit-text-fill-color: currentColor !important");
    expect(layer).toContain("color: #f7faff !important");
    expect(layer).toContain("color: #d7e3f2 !important");
  });

  it("stays customer-only and parseable with balanced comments", () => {
    expect(layer).not.toMatch(/admin-portal|admin-mining|admin-rail/);
    expect(customerOverrides.match(/\/\*/g)?.length ?? 0).toBe(customerOverrides.match(/\*\//g)?.length ?? 0);
  });
});
