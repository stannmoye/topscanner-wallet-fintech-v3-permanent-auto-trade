import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Performance contract for the /customer route. The portal must not download
// every theme's dedicated stylesheet on each visit: Gold Luxe, the customer
// reference geometry and the shared customer overrides are the paint baseline
// every customer theme sits on and always load, while the two ~220 KB Aurora
// Modern / Emerald Finance recolour twins are fetched only for the active theme
// (at first paint and again whenever the applied theme changes).
const entry = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
const customerBlock = entry.slice(entry.indexOf('startsWith("/customer")'));

describe("customer theme stylesheet payload", () => {
  it("loads the shared customer paint baseline unconditionally", () => {
    expect(customerBlock).toContain('await import("./gold-luxe-theme.css")');
    expect(customerBlock).toContain('await import("./customer-reference.css")');
    expect(customerBlock).toContain('await import("./customer-theme-overrides.css")');
    expect(customerBlock).toContain('await import("./bull-life.css")');
  });

  it("gates the Aurora Modern / Emerald Finance twins behind the active theme", () => {
    // The twins are selected through a single theme-aware helper…
    expect(customerBlock).toContain("const ensureThemeTwin");
    expect(customerBlock).toContain('theme === "aurora-modern"');
    expect(customerBlock).toContain('theme === "emerald-finance"');
    // …and between the shared overrides and the bull layer the startup pass only
    // invokes that helper — it never imports a twin sheet directly, which is what
    // would download both ~220 KB layers on every visit.
    const between = customerBlock.slice(
      customerBlock.indexOf('await import("./customer-theme-overrides.css")'),
      customerBlock.indexOf('await import("./bull-life.css")'),
    );
    expect(between).toContain("await ensureThemeTwin(");
    expect(between).not.toContain('import("./aurora-modern-theme.css")');
    expect(between).not.toContain('import("./emerald-finance-theme.css")');
  });

  it("keeps the twin import literals so the per-theme contracts stay satisfied", () => {
    expect(entry).toContain('await import("./aurora-modern-theme.css")');
    expect(entry).toContain('await import("./emerald-finance-theme.css")');
  });

  it("re-resolves the active twin when the applied theme changes", () => {
    expect(customerBlock).toContain("new MutationObserver(");
    expect(customerBlock).toContain('attributeFilter: ["data-arb-theme"]');
    expect(customerBlock).toContain("await ensureThemeTwin(document.documentElement.dataset.arbTheme");
  });
});
