import { describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import { ADMIN_PERMISSION_GROUP_IDS, resolveAdminPermissionGroupId } from "@shared/admin-permissions";

// Every tRPC path that sits behind the administrator gate must resolve to exactly
// one administrator menu unit, so the server-enforced per-menu gate can never
// silently allow or deny the wrong section.
const ADMIN_SURFACE_PREFIXES = ["adminOperations.", "companyCatalogueReference.", "bonuses.", "publish."];

describe("administrator permission surface mapping", () => {
  const paths = Object.keys(appRouter._def.procedures).sort();
  const adminPaths = paths.filter((path) => ADMIN_SURFACE_PREFIXES.some((prefix) => path.startsWith(prefix)));

  it("enumerates the administrator surface", () => {
    expect(adminPaths.length).toBeGreaterThan(300);
  });

  it("maps every administrator-surface procedure to a menu unit", () => {
    const unmapped = adminPaths.filter((path) => resolveAdminPermissionGroupId(path) === null);
    expect(unmapped, "Unmapped administrator procedures: " + unmapped.join(", ")).toEqual([]);
  });

  it("only ever returns canonical menu unit ids", () => {
    for (const path of adminPaths) {
      const group = resolveAdminPermissionGroupId(path);
      if (group !== null) expect(ADMIN_PERMISSION_GROUP_IDS).toContain(group);
    }
  });

  it("keeps the customer, auth and privacy surfaces out of the menu gate", () => {
    for (const path of ["customer.balances", "auth.me", "privacy.currentPolicy", "system.health"]) {
      expect(resolveAdminPermissionGroupId(path)).toBeNull();
    }
  });
});
