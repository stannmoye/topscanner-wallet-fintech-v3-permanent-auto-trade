import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adminNavigationGroups, adminSecondaryNavigationGroupIds, allAdminNavigationItems } from "./admin-navigation";

const component = readFileSync(new URL("./components/AdminRiskConsole.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./components/admin-risk-console.css", import.meta.url), "utf8");
const navigation = readFileSync(new URL("./admin-navigation.ts", import.meta.url), "utf8");
const appSource = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

describe("admin fraud/risk console (Stage 9, item 10)", () => {
  it("exposes the single AdminRiskConsole component", () => {
    expect(component).toContain("export function AdminRiskConsole");
  });

  it("reads only existing administrator queries and polls visibility-aware", () => {
    expect(component).toContain("trpc.adminOperations");
    expect(component).toContain("visibilityAwareRefetchInterval");
    // There is no admin riskReports/customerSessions query — scoring is derived
    // from these existing queries only.
    for (const query of ["customers", "devices", "deviceOversightSummary", "signInActivity"]) {
      expect(component).toContain(`trpc.adminOperations.${query}.useQuery`);
    }
  });

  it("discloses the advisory rule set, bands and the review-queue threshold", () => {
    expect(component).toContain("advisory");
    expect(component).toContain("not a credit score");
    for (const band of ["Low", "Watch", "Elevated", "High", "Critical"]) {
      expect(component).toContain(`label: "${band}"`);
    }
    expect(component).toContain("score >= 20");
    // Every flag names its label, weight and the stored field it read.
    expect(component).toContain("label: string; weight: number; evidence: string");
  });

  it("renders explicit unavailable states and never fabricates a value", () => {
    expect(component).toContain("Unavailable");
    expect(component).toContain("sourceAvailable");
    expect(component).toContain("could not be read");
  });

  it("mounts the shared Reveal wrapper without the unsupported as prop", () => {
    expect(component).toContain('<Reveal className="arc">');
    expect(component).not.toContain('as="section"');
    expect(component).not.toContain('as={"section"}');
  });
});

describe("admin navigation registry — Fraud & Risk Console item", () => {
  it("adds exactly one item into the verification-risk group, now surfaced in the admin left rail", () => {
    expect(navigation).toContain('id: "risk-console", target: "riskConsole", label: "Fraud & Risk Console"');
    // The KYC / risk group is a primary left-rail menu with its own submenu, not a right-drawer group.
    expect([...adminSecondaryNavigationGroupIds]).not.toContain("verification-risk");
    expect([...adminSecondaryNavigationGroupIds]).not.toContain("riskConsole");
    const group = adminNavigationGroups.find((entry) => entry.id === "verification-risk");
    expect(group?.items.map((item) => item.target)).toContain("riskConsole");
    expect(allAdminNavigationItems.some((item) => item.target === "riskConsole")).toBe(true);
  });

  it("keeps one owner for the new target and never adds a second trade- group", () => {
    const owners = adminNavigationGroups.flatMap((group) => group.items).filter((item) => item.target === "riskConsole");
    expect(owners).toHaveLength(1);
    expect(adminNavigationGroups.filter((group) => group.id.startsWith("trade-"))).toHaveLength(1);
  });
});

describe("admin portal mounting — fraud & risk console", () => {
  it("lazy-loads the component and renders it inside the admin portal boundary", () => {
    expect(appSource).toContain('const AdminRiskConsole = lazy(() => import("@/components/AdminRiskConsole")');
    expect(appSource).toContain('section==="riskConsole"');
    expect(appSource).toContain("<AdminRiskConsole/>");
  });

  it("styles the console with design tokens, a reduced-motion opt-out and focus-visible", () => {
    expect(css).toContain(".arc{");
    expect(css).toContain("var(--arb-color-surface");
    expect(css).toContain("var(--arb-color-accent");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain(":focus-visible");
  });
});
