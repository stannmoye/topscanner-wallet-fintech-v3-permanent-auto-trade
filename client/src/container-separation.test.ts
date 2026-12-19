import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./container-separation.css", import.meta.url), "utf8");
const entry = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");

describe("portal container separation layer", () => {
  it("loads last so the separation settles on top of every theme", () => {
    const separationImport = entry.indexOf('import "./container-separation.css"');
    expect(separationImport).toBeGreaterThan(-1);
    expect(separationImport).toBeGreaterThan(entry.indexOf('import "./clean-light-theme.css"'));
    expect(separationImport).toBeGreaterThan(entry.indexOf('import "./portal-design-pass4.css"'));
  });

  it("keeps stacked portal blocks and cards from touching", () => {
    expect(css).toContain(".arb-page.portal-page > * + *");
    expect(css).toContain("margin-block-start");
    expect(css).toContain(".settings-card");
    expect(css).toContain(".arb-card");
    expect(css).toContain(".customer-panel");
    expect(css).toContain(".customer-ledger-panel");
  });

  it("holds a visible grid gap and a compact-device minimum", () => {
    expect(css).toContain(".admin-kpi-grid");
    expect(css).toContain(".customer-metric-grid");
    expect(css).toContain("gap:");
    expect(css).toContain("@media (max-width: 600px)");
  });
});
