import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// "Original" is the platform default theme. Unlike the generated Aurora /
// Emerald recolour twins and the hand-authored Clean Light sheet, it has no
// dedicated theme stylesheet: its navy/dark palette lives in theme-system.css
// (the `:root, :root[data-arb-theme="original"]` block). This contract locks the
// *structural* parity work that folds it into the Gold Luxe reference design
// layer — identical structure, feature suite and responsive/mobile composition
// — while keeping its own navy palette (no Gold or Clean Light paint).
const overrides = readFileSync(new URL("./customer-theme-overrides.css", import.meta.url), "utf8");
const themeSystem = readFileSync(new URL("./theme-system.css", import.meta.url), "utf8");
const entry = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");

const GROUP3 = ':is(:root[data-arb-theme="gold-luxe"],:root[data-arb-theme="clean-light"],:root[data-arb-theme="original"],:root[data-arb-theme="midnight-premium"])';
const CL2 = ':is(:root[data-arb-theme="clean-light"],:root[data-arb-theme="original"],:root[data-arb-theme="midnight-premium"])';

const PAINT = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|gradient|box-shadow|text-shadow|(?<![-\w])background\s*:|(?<![-\w])color\s*:|--gl-|--cl-|border-color\s*:/;

// Every rule body whose selector names the Original theme, so we can prove the
// widened guards carry geometry only and never import another theme's paint.
function originalRuleBodies(css: string): string[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const bodies: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(clean))) {
    if (match[1].includes('[data-arb-theme="original"]')) bodies.push(match[2]);
  }
  return bodies;
}

describe("Original — Gold Luxe structural parity", () => {
  it("defines Original as the default dark theme with its own navy palette", () => {
    // Original is the fallback `:root` theme, so it loads for every route.
    expect(themeSystem).toContain(':root[data-arb-theme="original"]');
    expect(themeSystem).toContain(":root,");
    expect(themeSystem).toContain("--arb-color-canvas");
    expect(themeSystem).toContain("--arb-color-surface");
    // Its own navy palette — never the Gold Luxe accent.
    const original = themeSystem.slice(0, themeSystem.indexOf(':root[data-arb-theme="midnight-premium"]'));
    expect(original).not.toContain("#ffc329");
    expect(original).not.toContain("--gl-gold");
  });

  it("loads the base sheet for every route and the customer overrides only for customers", () => {
    expect(entry).toContain('import "./theme-system.css"');
    const customerBlock = entry.slice(entry.indexOf('startsWith("/customer")'));
    expect(customerBlock).toContain('await import("./customer-theme-overrides.css")');
    expect(customerBlock).toContain('await import("./gold-luxe-theme.css")');
  });

  it("joins the Gold Luxe geometry layer through grouped guards, not duplicated rules", () => {
    // The Clean Light geometry siblings were widened to include Original…
    expect(overrides).toContain(CL2 + "[data-arb-theme] .customer-portal .portal-header{");
    // …and the shared Gold + Clean Light group now reads Gold + Clean Light + Original.
    expect(overrides).toContain(GROUP3 + "[data-arb-theme] body .customer-portal");
    // No accidental guard nesting was introduced by the widening.
    expect(overrides).not.toContain(":is(:is(");
  });

  it("mirrors feature 01 — editorial page rhythm — at the same frame width", () => {
    expect(overrides).toContain(CL2 + " body .customer-portal .portal-page{");
    expect(overrides).toContain("max-width: 1440px !important;");
    expect(overrides).toContain("padding-inline: clamp(15px,2.3vw,34px) !important}");
  });

  it("shares the mobile structure-parity and density composition", () => {
    expect(overrides).toContain(GROUP3 + "[data-arb-theme] body .customer-portal .customer-workspace-categories {");
    expect(overrides).toContain(GROUP3 + "[data-arb-theme] body .customer-portal .customer-metric-grid {");
    // Three compact workspace tiles per row on phones, two for the metric grid.
    expect(overrides).toContain("grid-template-columns: repeat(3,minmax(0,1fr)) !important;");
    expect(overrides).toContain("grid-template-columns: repeat(2,minmax(0,1fr)) !important;");
  });

  it("inherits the geometry with no Gold or Clean Light paint bleed", () => {
    const bodies = originalRuleBodies(overrides);
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) {
      expect(body, "Original geometry rule must stay colour-free: " + body.slice(0, 120)).not.toMatch(PAINT);
    }
  });

  it("keeps the shared customer stylesheet parseable after the widening", () => {
    expect(overrides.match(/\/\*/g)?.length ?? 0).toBe(overrides.match(/\*\//g)?.length ?? 0);
    expect(overrides.match(/\{/g)?.length ?? 0).toBe(overrides.match(/\}/g)?.length ?? 0);
  });
});
