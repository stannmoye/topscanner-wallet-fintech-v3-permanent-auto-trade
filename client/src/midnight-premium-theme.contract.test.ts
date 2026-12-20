import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// "Midnight Premium" is one of the two default-sheet themes: like Original it
// has no dedicated stylesheet — its violet-on-navy palette lives in
// theme-system.css (`:root[data-arb-theme="midnight-premium"]`). This contract
// locks the *structural* parity work that folds it into the Gold Luxe reference
// design layer — identical structure, feature suite and responsive/mobile
// composition — while keeping its own palette (no Gold or Clean Light paint).
const overrides = readFileSync(new URL("./customer-theme-overrides.css", import.meta.url), "utf8");
const themeSystem = readFileSync(new URL("./theme-system.css", import.meta.url), "utf8");
const entry = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");

const GROUP3 = ':is(:root[data-arb-theme="gold-luxe"],:root[data-arb-theme="clean-light"],:root[data-arb-theme="original"],:root[data-arb-theme="midnight-premium"])';
const CL2 = ':is(:root[data-arb-theme="clean-light"],:root[data-arb-theme="original"],:root[data-arb-theme="midnight-premium"])';

const PAINT = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(|gradient|box-shadow|text-shadow|(?<![-\w])background\s*:|(?<![-\w])color\s*:|--gl-|--cl-|border-color\s*:/;

// Every rule body whose selector names the Midnight Premium theme, so we can
// prove the widened guards carry geometry only and never import another theme's
// paint.
function themedRuleBodies(css: string, theme: string): string[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const bodies: string[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(clean))) {
    if (match[1].includes('[data-arb-theme="' + theme + '"]')) bodies.push(match[2]);
  }
  return bodies;
}

describe("Midnight Premium — Gold Luxe structural parity", () => {
  it("defines Midnight Premium as a dark theme with its own violet-on-navy palette", () => {
    expect(themeSystem).toContain(':root[data-arb-theme="midnight-premium"]');
    expect(themeSystem).toContain("--arb-color-canvas");
    // Its own palette — never the Gold Luxe accent.
    expect(themeSystem).toContain("#070b18");
    expect(themeSystem).toContain("#b8a4ff");
    const beforeCleanLight = themeSystem.slice(0, themeSystem.indexOf(':root[data-arb-theme="clean-light"]'));
    expect(beforeCleanLight).not.toContain("#ffc329");
    expect(beforeCleanLight).not.toContain("--gl-gold");
  });

  it("loads the base sheet for every route and the customer overrides only for customers", () => {
    expect(entry).toContain('import "./theme-system.css"');
    const customerBlock = entry.slice(entry.indexOf('startsWith("/customer")'));
    expect(customerBlock).toContain('await import("./customer-theme-overrides.css")');
    expect(customerBlock).toContain('await import("./gold-luxe-theme.css")');
  });

  it("joins the Gold Luxe geometry layer through grouped guards, not duplicated rules", () => {
    expect(overrides).toContain(CL2 + "[data-arb-theme] .customer-portal .portal-header{");
    expect(overrides).toContain(GROUP3 + "[data-arb-theme] body .customer-portal");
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
    expect(overrides).toContain("grid-template-columns: repeat(3,minmax(0,1fr)) !important;");
    expect(overrides).toContain("grid-template-columns: repeat(2,minmax(0,1fr)) !important;");
  });

  it("inherits the geometry with no Gold or Clean Light paint bleed", () => {
    const bodies = themedRuleBodies(overrides, "midnight-premium");
    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) {
      expect(body, "Midnight Premium geometry rule must stay colour-free: " + body.slice(0, 120)).not.toMatch(PAINT);
    }
  });

  it("keeps the shared customer stylesheet parseable after the widening", () => {
    expect(overrides.match(/\/\*/g)?.length ?? 0).toBe(overrides.match(/\*\//g)?.length ?? 0);
    expect(overrides.match(/\{/g)?.length ?? 0).toBe(overrides.match(/\}/g)?.length ?? 0);
  });
});
