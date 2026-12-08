import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  adminNavigationGroups,
  adminSecondaryNavigationGroupIds,
} from "./admin-navigation";
import { csvCell, paginate, toCsv, toggleInList } from "./admin-data-table";

const componentSource = readFileSync(new URL("./components/AdminSavedViews.tsx", import.meta.url), "utf8");
const cssSource = readFileSync(new URL("./components/admin-saved-views.css", import.meta.url), "utf8");
const appSource = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

// Roadmap item 16 / Stage S14 — administrator saved views + bulk table actions.
describe("Admin Saved Views & Bulk Actions (item 16)", () => {
  it("exposes the AdminSavedViews screen and its three capabilities", () => {
    expect(componentSource).toContain("export function AdminSavedViews()");
    expect(componentSource).toContain("Saved Views &amp; Bulk Actions");
    expect(componentSource).toContain("Save view");
    expect(componentSource).toContain("Apply tag");
    expect(componentSource).toContain("Export selected CSV");
    expect(componentSource).toContain("Visible columns");
  });

  it("reads only the existing directory query and polls visibility-aware", () => {
    expect(componentSource).toContain("trpc.adminOperations.customers.useQuery");
    expect(componentSource).toContain("visibilityAwareRefetchInterval");
    // No invented endpoint or mutation.
    expect(componentSource).not.toContain("useMutation");
  });

  it("reuses the shared admin table helper for views, paging, CSV and columns", () => {
    for (const symbol of [
      "createSavedViewId",
      "loadSavedViews",
      "persistSavedViews",
      "paginate",
      "toCsv",
      "downloadCsv",
      "toggleInList",
      "SAVED_VIEW_PAGE_SIZES",
    ]) {
      expect(componentSource, symbol).toContain(symbol);
    }
  });

  it("states the browser-local / client-side limitations honestly", () => {
    expect(componentSource).toContain("this browser only");
    expect(componentSource).toContain("local annotation");
    expect(componentSource).toContain("does not change the customer record");
    expect(componentSource).toContain("no server pagination endpoint");
    expect(componentSource).toContain("client-side");
    expect(componentSource).toContain("no value is fabricated");
  });

  it("wraps the surface in the shared Reveal primitive with no `as` prop", () => {
    expect(componentSource).toContain('<Reveal className="sv">');
    expect(componentSource).toContain("AnimatedNumber");
    expect(componentSource).not.toMatch(/<Reveal[^>]*\bas=/);
  });

  it("registers exactly one primary nav group owning savedViews, off the trade- prefix", () => {
    const group = adminNavigationGroups.find((item) => item.id === "data-views");
    expect(group?.label).toBe("Saved Views");
    expect(group?.items.map((item) => item.target)).toEqual(["savedViews"]);
    expect(group?.items[0]?.id).toBe("saved-views");
    // One owner for the target across the whole registry.
    expect(adminNavigationGroups.flatMap((item) => item.items).filter((item) => item.target === "savedViews")).toHaveLength(1);
    // The new group is NOT a right-drawer group and is not a second trade- group.
    expect([...adminSecondaryNavigationGroupIds]).not.toContain("data-views");
    expect(adminNavigationGroups.filter((item) => item.id.startsWith("trade-"))).toHaveLength(1);
  });

  it("lazy-imports and mounts the screen inside the admin render boundary", () => {
    expect(appSource).toContain(
      'const AdminSavedViews = lazy(() => import("@/components/AdminSavedViews").then((module) => ({ default: module.AdminSavedViews })));',
    );
    expect(appSource).toContain('section==="savedViews"&&<Suspense');
    expect(appSource).toContain("<AdminSavedViews/>");
  });

  it("styles with design tokens and honours reduced motion + responsive stacking", () => {
    expect(cssSource).toContain(".sv {");
    expect(cssSource).toContain("var(--arb-color-surface");
    expect(cssSource).toContain("var(--arb-color-accent");
    expect(cssSource).toContain("@media (prefers-reduced-motion: reduce)");
    expect(cssSource).toContain("@media (max-width: 900px)");
  });
});

// Real behaviour checks over the shared helper (no DOM needed).
describe("admin-data-table helpers", () => {
  it("paginates and clamps the page into range", () => {
    const rows = Array.from({ length: 12 }, (_, index) => index + 1);
    const first = paginate(rows, 1, 5);
    expect(first.rows).toEqual([1, 2, 3, 4, 5]);
    expect(first.pageCount).toBe(3);
    const clamped = paginate(rows, 99, 5);
    expect(clamped.page).toBe(3);
    expect(clamped.rows).toEqual([11, 12]);
  });

  it("escapes CSV cells and serialises selected columns", () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('he said "hi"')).toBe('"he said ""hi"""');
    expect(csvCell(null)).toBe("");
    const csv = toCsv(
      [
        { key: "name", label: "Name" },
        { key: "email", label: "Email" },
      ],
      [{ name: "Ada, L", email: "ada@example.com" }],
    );
    expect(csv).toBe('Name,Email\r\n"Ada, L",ada@example.com');
  });

  it("toggles list membership", () => {
    expect(toggleInList(["a"], "b")).toEqual(["a", "b"]);
    expect(toggleInList(["a", "b"], "a")).toEqual(["b"]);
  });
});
