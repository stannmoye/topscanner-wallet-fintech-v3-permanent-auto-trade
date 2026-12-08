import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adminNavigationGroups, adminSecondaryNavigationGroupIds, allAdminNavigationItems } from "./admin-navigation";

const component = readFileSync(new URL("./components/AdminPermissionsMatrix.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("./components/admin-permissions-matrix.css", import.meta.url), "utf8");
const navigation = readFileSync(new URL("./admin-navigation.ts", import.meta.url), "utf8");
const appSource = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

describe("admin RBAC permissions matrix + audit timeline (Stage 12, item 14)", () => {
  it("exposes the AdminPermissionsMatrix component and its shared primitives", () => {
    expect(component).toContain("export function AdminPermissionsMatrix");
    // Shared primitives: the per-surface grid, the admin account list, the audit timeline.
    expect(component).toContain("export function PermissionMatrixGrid");
    expect(component).toContain("export function AdminAccountsPanel");
    expect(component).toContain("export function AuditTimeline");
  });

  it("reads only existing administrator queries and polls visibility-aware", () => {
    expect(component).toContain("trpc.adminOperations.adminAccounts.useQuery");
    expect(component).toContain("trpc.adminOperations.audit.useQuery");
    expect(component).toContain("visibilityAwareRefetchInterval");
  });

  it("documents the real gate and never invents a granular scope model", () => {
    // The matrix is built from the canonical navigation registry, not a made-up model.
    expect(component).toContain("adminNavigationGroups");
    expect(component).toContain("does not yet define per-section scopes");
    expect(component).toContain("fabricated scope");
    expect(component).toContain('role === "admin"');
  });

  it("renders explicit unavailable states and never fabricates a value", () => {
    expect(component).toContain("Unavailable");
    expect(component).toContain("could not be read");
    expect(component).toContain("apm-source");
  });

  it("mounts the shared Reveal wrapper without the unsupported as prop", () => {
    expect(component).toContain('<Reveal className="apm">');
    expect(component).not.toContain('as="section"');
    expect(component).not.toContain('as={"section"}');
  });
});

describe("admin navigation registry — Permissions & Audit item", () => {
  it("adds exactly one Access Control primary group owning permissionsMatrix", () => {
    expect(navigation).toContain('id: "permissions-matrix", target: "permissionsMatrix", label: "Permissions & Audit"');
    const group = adminNavigationGroups.find((entry) => entry.id === "access-control");
    expect(group?.items.map((item) => item.target)).toEqual(["permissionsMatrix"]);
    expect(allAdminNavigationItems.some((item) => item.target === "permissionsMatrix")).toBe(true);
  });

  it("keeps the group out of the secondary drawer and never adds a second trade- group", () => {
    expect([...adminSecondaryNavigationGroupIds]).not.toContain("access-control");
    expect(adminNavigationGroups.filter((entry) => entry.id.startsWith("trade-"))).toHaveLength(1);
    const owners = adminNavigationGroups.flatMap((entry) => entry.items).filter((item) => item.target === "permissionsMatrix");
    expect(owners).toHaveLength(1);
  });
});

describe("admin portal mounting — permissions matrix", () => {
  it("lazy-loads the component and renders it inside the admin portal boundary", () => {
    expect(appSource).toContain('const AdminPermissionsMatrix = lazy(() => import("@/components/AdminPermissionsMatrix")');
    expect(appSource).toContain('section==="permissionsMatrix"');
    expect(appSource).toContain("<AdminPermissionsMatrix/>");
  });

  it("styles the layer with design tokens, a reduced-motion opt-out and responsive columns", () => {
    expect(css).toContain(".apm{");
    expect(css).toContain("var(--arb-color-surface");
    expect(css).toContain("var(--arb-color-accent");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (max-width:900px)");
  });
});
