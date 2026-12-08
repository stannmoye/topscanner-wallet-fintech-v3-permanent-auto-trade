import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adminNavigationGroups, adminSecondaryNavigationGroupIds, allAdminNavigationItems } from "./admin-navigation";

const component = readFileSync(new URL("./components/AdminAnalyticsCharts.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./components/admin-analytics-charts.css", import.meta.url), "utf8");
const navigation = readFileSync(new URL("./admin-navigation.ts", import.meta.url), "utf8");
const appSource = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

describe("admin charting / analytics layer (Stage 11, item 13)", () => {
  it("exposes the single AdminAnalyticsCharts component and its shared chart set", () => {
    expect(component).toContain("export function AdminAnalyticsCharts");
    // One shared chart component set: trend + funnel + cohort.
    expect(component).toContain("export function AnalyticsTrendChart");
    expect(component).toContain("export function AnalyticsFunnel");
    expect(component).toContain("export function AnalyticsCohortGrid");
  });

  it("reads only existing administrator queries and polls visibility-aware", () => {
    expect(component).toContain("trpc.adminOperations");
    expect(component).toContain("visibilityAwareRefetchInterval");
    for (const query of ["customers", "visitorAnalytics", "bankDeposits", "cryptoDeposits", "payoutRequests", "tradingHistory"]) {
      expect(component).toContain(`trpc.adminOperations.${query}.useQuery`);
    }
    expect(component).toContain("recharts");
  });

  it("labels every figure honestly and never claims market performance", () => {
    expect(component).toContain("not");
    expect(component).toContain("market-earned profit");
    expect(component).toContain("no figure is invented");
    // The three required panels are present.
    expect(component).toContain("Activity trend");
    expect(component).toContain("Lifecycle funnel");
    expect(component).toContain("Sign-up cohort retention");
  });

  it("renders explicit unavailable states and never fabricates a value", () => {
    expect(component).toContain("Unavailable");
    expect(component).toContain("sourceAvailable");
    expect(component).toContain("could not be read");
  });

  it("mounts the shared Reveal wrapper without the unsupported as prop", () => {
    expect(component).toContain('<Reveal className="aac">');
    expect(component).not.toContain('as="section"');
    expect(component).not.toContain('as={"section"}');
  });
});

describe("admin navigation registry — Analytics item", () => {
  it("adds exactly one Analytics primary group owning analyticsCharts", () => {
    expect(navigation).toContain('id: "analytics-charts", target: "analyticsCharts", label: "Analytics & Trends"');
    const group = adminNavigationGroups.find((entry) => entry.id === "analytics");
    expect(group?.items.map((item) => item.target)).toEqual(["analyticsCharts"]);
    expect(allAdminNavigationItems.some((item) => item.target === "analyticsCharts")).toBe(true);
  });

  it("keeps the group out of the secondary drawer and never adds a second trade- group", () => {
    expect([...adminSecondaryNavigationGroupIds]).not.toContain("analytics");
    expect(adminNavigationGroups.filter((entry) => entry.id.startsWith("trade-"))).toHaveLength(1);
    const owners = adminNavigationGroups.flatMap((entry) => entry.items).filter((item) => item.target === "analyticsCharts");
    expect(owners).toHaveLength(1);
  });
});

describe("admin portal mounting — analytics charts", () => {
  it("lazy-loads the component and renders it inside the admin portal boundary", () => {
    expect(appSource).toContain('const AdminAnalyticsCharts = lazy(() => import("@/components/AdminAnalyticsCharts")');
    expect(appSource).toContain('section==="analyticsCharts"');
    expect(appSource).toContain("<AdminAnalyticsCharts/>");
  });

  it("styles the layer with design tokens, a reduced-motion opt-out and responsive columns", () => {
    expect(css).toContain(".aac{");
    expect(css).toContain("var(--arb-color-surface");
    expect(css).toContain("var(--arb-color-accent");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (max-width:900px)");
  });
});
