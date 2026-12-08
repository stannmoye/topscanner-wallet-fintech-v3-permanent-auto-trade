import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const component = readFileSync(new URL("./components/CommandPalette.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./components/command-palette.css", import.meta.url), "utf8");
const appSource = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

describe("global command palette (Stage 2)", () => {
  it("is mounted inside the administrator portal header only", () => {
    expect(appSource).toContain('import { CommandPalette } from "@/components/CommandPalette";');
    expect(appSource).toContain('<PortalHeader mode="admin" onNavigate={navigateAdmin}><CommandPalette /></PortalHeader>');
    // The customer portal, login/registration and the marketing gateway never mount the palette.
    expect(appSource).not.toContain("<CustomerPortal /><CommandPalette />");
    expect(appSource).not.toContain("<AdminRoute /><CommandPalette />");
    expect(appSource).toContain('if (pathname === "/") return <PortalGateway />;');
  });

  it("opens on Command/Ctrl + K and closes on Escape", () => {
    expect(component).toContain('event.key.toLowerCase() === "k"');
    expect(component).toContain("event.metaKey || event.ctrlKey");
    expect(component).toContain('if (event.key === "Escape") setOpen(false);');
  });

  it("gates administrator record queries on an open palette in the admin console only", () => {
    expect(component).toContain("const recordsEnabled = open && adminMode;");
    expect(component).toContain("trpc.adminOperations.customers.useQuery(undefined, {");
    expect(component).toContain("trpc.adminOperations.tickets.useQuery(undefined, {");
    expect(component).toContain("trpc.adminOperations.payoutRequests.useQuery(");
    // Every record query is disabled unless the palette is open on the console.
    expect(component.match(/enabled: recordsEnabled/g)?.length).toBe(3);
  });

  it("navigates the active portal through the URL-backed route and emits popstate", () => {
    expect(component).toContain('import { pushPortalRoute } from "@/lib/portal-route";');
    expect(component).toContain("pushPortalRoute(section, focus ?? null, defaultSection);");
    expect(component).toContain('window.dispatchEvent(new PopStateEvent("popstate"));');
  });

  it("searches the administrator destination registry (gated by per-menu permissions) and a curated customer list", () => {
    expect(component).toContain('import { adminNavigationGroups, filterAdminNavigationGroups } from "@/admin-navigation";');
    expect(component).toContain("filterAdminNavigationGroups(adminNavigationGroups, adminPermissionSummary).flatMap((group) =>");
    expect(component).toContain("const CUSTOMER_DESTINATIONS: CustomerDestination[] = [");
  });

  it("styles with semantic tokens and honours reduced motion", () => {
    expect(css).toContain("var(--arb-color-surface)");
    expect(css).toContain("var(--arb-color-accent)");
    expect(css).toContain("prefers-reduced-motion");
    expect(css).toContain("@media (max-width: 600px)");
  });
});
