import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adminNavigationGroups, adminSecondaryNavigationGroupIds, allAdminNavigationItems } from "./admin-navigation";

const component = readFileSync(new URL("./components/AdminOperationsCommandCenter.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./components/admin-operations-command-center.css", import.meta.url), "utf8");
const navigation = readFileSync(new URL("./admin-navigation.ts", import.meta.url), "utf8");
const appSource = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

describe("admin real-time operations command centre (Stage 8, item 9)", () => {
  it("exposes the single AdminOperationsCommandCenter component", () => {
    expect(component).toContain("export function AdminOperationsCommandCenter");
  });

  it("reads only existing administrator operations queries and polls visibility-aware", () => {
    expect(component).toContain("trpc.adminOperations");
    expect(component).toContain("visibilityAwareRefetchInterval");
    // Every figure is read from an existing admin query — no new endpoint.
    for (const query of ["customers", "visitorAnalytics", "bankDeposits", "cryptoDeposits", "payoutRequests", "tickets", "tradingHistory", "workerHealth"]) {
      expect(component).toContain(`trpc.adminOperations.${query}.useQuery`);
    }
  });

  it("names the source on each tile and renders an explicit unavailable state", () => {
    expect(component).toContain("Source: ");
    expect(component).toContain("aocc-tile-value is-unavailable");
    expect(component).toContain("Unavailable");
  });

  it("mounts the shared Reveal wrapper without the unsupported as prop", () => {
    expect(component).toContain('<Reveal className="aocc">');
    expect(component).not.toContain('as="section"');
    expect(component).not.toContain('as={"section"}');
  });

  it("navigates the alert rail through the shared admin-navigate event", () => {
    expect(component).toContain('window.dispatchEvent(new CustomEvent("admin-navigate", { detail: target }))');
    for (const target of ["manualPayouts", "bankDeposits", "cryptoDeposits", "suiteTickets", "tradeHistory"]) {
      expect(component).toContain(`target: "${target}"`);
    }
  });
});

describe("admin navigation registry — Live Command Centre group", () => {
  it("adds one new primary group owning the command-centre item", () => {
    expect(navigation).toContain('{ id: "operations-command"');
    expect(navigation).toContain('target: "operationsCommand"');
    const group = adminNavigationGroups.find((entry) => entry.id === "operations-command");
    expect(group?.items.map((item) => item.target)).toEqual(["operationsCommand"]);
    expect(group?.items.map((item) => item.id)).toEqual(["operations-command-centre"]);
    expect(allAdminNavigationItems.some((item) => item.target === "operationsCommand")).toBe(true);
  });

  it("keeps the group primary (never the secondary drawer) and never adds a second trade- group", () => {
    expect([...adminSecondaryNavigationGroupIds]).not.toContain("operations-command");
    expect(adminNavigationGroups.filter((group) => group.id.startsWith("trade-"))).toHaveLength(1);
  });
});

describe("admin portal mounting — operations command centre", () => {
  it("lazy-loads the component and renders it inside the admin portal boundary", () => {
    expect(appSource).toContain(
      'const AdminOperationsCommandCenter = lazy(() => import("@/components/AdminOperationsCommandCenter")',
    );
    expect(appSource).toContain('{section==="operationsCommand"&&<Suspense');
    expect(appSource).toContain("<AdminOperationsCommandCenter/>");
  });

  it("styles the command centre with design tokens and a reduced-motion opt-out", () => {
    expect(css).toContain(".aocc{");
    expect(css).toContain("var(--arb-color-surface");
    expect(css).toContain("var(--arb-color-accent");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });
});
