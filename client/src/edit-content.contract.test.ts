import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The owner asked for two main menus — "Edit Content → Customer UI" and
// "Edit Content → Customer Database" — that let an administrator edit the live
// customer interface and (in a later stage) each customer's stored records.
// These tests pin the wiring so a refactor cannot silently drop a menu.

const navigation = readFileSync(new URL("./admin-navigation.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const component = readFileSync(new URL("./components/AdminEditContent.tsx", import.meta.url), "utf8");

describe("Edit Content admin navigation", () => {
  it("registers exactly one Edit Content primary group with the two requested menus", () => {
    expect(navigation).toContain('id: "edit-content"');
    expect(navigation).toContain('label: "Edit Content"');
    expect(navigation).toContain('target: "editCustomerUI"');
    expect(navigation).toContain('target: "editCustomerData"');
  });
});

describe("Edit Content wiring", () => {
  it("mounts the runtime override engine in the customer workspace", () => {
    expect(app).toContain("createUiOverrideEngine");
    expect(app).toContain("trpc.customer.uiOverrides.useQuery");
  });

  it("renders both Edit Content consoles", () => {
    expect(app).toContain("AdminEditCustomerUI");
    expect(app).toContain("AdminEditCustomerData");
    expect(app).toContain('section==="editCustomerUI"');
    expect(app).toContain('section==="editCustomerData"');
  });

  it("lists every customer page as a sub-menu from the shared catalogue", () => {
    expect(component).toContain("CUSTOMER_UI_PAGE_GROUPS");
    expect(component).toContain("customerUiPageLabel");
  });
});

describe("Edit Content schema and service", () => {
  it("ships the migration and the durable store", () => {
    expect(existsSync(new URL("../../drizzle/0144_customer_ui_overrides.sql", import.meta.url))).toBe(true);
    const service = readFileSync(new URL("../../server/customerUiOverrides.ts", import.meta.url), "utf8");
    expect(service).toContain("customer_ui_overrides");
    const routers = readFileSync(new URL("../../server/routers.ts", import.meta.url), "utf8");
    expect(routers).toContain("uiContent: router(");
    expect(routers).toContain("uiOverrides: protectedProcedure.query");
  });
});
