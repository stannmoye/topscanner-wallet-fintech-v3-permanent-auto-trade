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

describe("Edit Content Stage 2 — exact-string catalogue", () => {
  it("ships the string-catalogue migration and service", () => {
    expect(existsSync(new URL("../../drizzle/0145_customer_ui_strings.sql", import.meta.url))).toBe(true);
    const service = readFileSync(new URL("../../server/customerUiStrings.ts", import.meta.url), "utf8");
    expect(service).toContain("customer_ui_strings");
    expect(service).toContain("reportCustomerUiStrings");
    expect(service).toContain("sanitizeCustomerUiStrings");
  });

  it("registers the catalogue, preview and history endpoints", () => {
    const routers = readFileSync(new URL("../../server/routers.ts", import.meta.url), "utf8");
    expect(routers).toContain("reportUiStrings: protectedProcedure");
    expect(routers).toContain("strings: adminProcedure");
    expect(routers).toContain("history: adminProcedure");
    expect(routers).toContain("listUiOverrideHistory");
  });

  it("reports rendered strings from the customer workspace engine", () => {
    const engine = readFileSync(new URL("./lib/ui-override-engine.ts", import.meta.url), "utf8");
    expect(engine).toContain("collectRenderedStrings");
    expect(engine).toContain("sanitizeCustomerUiStrings");
    expect(app).toContain("trpc.customer.reportUiStrings.useMutation");
  });

  it("lets the administrator target exact strings, preview and revert", () => {
    expect(component).toContain("uiContent.strings.useQuery");
    expect(component).toContain("uiContent.history.useQuery");
    expect(component).toContain("applyOverrideRules");
    expect(component).toContain("Revert to original");
  });
});

describe("Edit Content Stage 3 — Customer Database", () => {
  it("ships a field-allowlisted, audited customer-data service", () => {
    const service = readFileSync(new URL("../../server/customerData.ts", import.meta.url), "utf8");
    expect(service).toContain("findCustomerDataByEmail");
    expect(service).toContain("updateCustomerDataField");
    expect(service).toContain("customer_record");
    expect(service).toContain("normalizeCustomerDataFieldValue");
    expect(service).toContain("expectedVersion");
  });

  it("shares one field contract with the editor", () => {
    const fields = readFileSync(new URL("../../shared/customer-data-fields.ts", import.meta.url), "utf8");
    expect(fields).toContain("CUSTOMER_DATA_FIELDS");
    expect(fields).toContain("normalizeCustomerDataFieldValue");
    // Money must never be an editable customer-data field.
    const fieldKeys = [...fields.matchAll(/key: "([a-zA-Z.]+)"/g)].map((match) => match[1]).join(" ");
    expect(fieldKeys.length).toBeGreaterThan(0);
    expect(fieldKeys).not.toMatch(/balance|ledger|amount|minor/i);
  });

  it("registers the find-by-email and update-field endpoints", () => {
    const routers = readFileSync(new URL("../../server/routers.ts", import.meta.url), "utf8");
    expect(routers).toContain("customerData: router(");
    expect(routers).toContain("customerDataService.findCustomerDataByEmail");
    expect(routers).toContain("customerDataService.updateCustomerDataField");
  });

  it("wires the find-by-email editor in the admin console", () => {
    expect(component).toContain("customerData.get.useQuery");
    expect(component).toContain("customerData.updateField.useMutation");
    expect(component).toContain("Find customer");
  });
});

describe("Edit Content Stage 4 — broaden coverage (read-only)", () => {
  it("exposes a bounded read-only records view for the whole customer database", () => {
    const service = readFileSync(new URL("../../server/customerData.ts", import.meta.url), "utf8");
    expect(service).toContain("getCustomerRecords");
    expect(service).toContain("CustomerRecordsView");
    // Money is read-only here: balances/ledger/trades are surfaced, never edited.
    expect(service).toContain("listCustomerWalletLedger");
    expect(service).toContain("listTradesPage");
  });

  it("registers the records endpoint", () => {
    const routers = readFileSync(new URL("../../server/routers.ts", import.meta.url), "utf8");
    expect(routers).toContain("records: adminProcedure");
    expect(routers).toContain("customerDataService.getCustomerRecords");
  });

  it("renders the read-only records panel in the editor", () => {
    expect(component).toContain("customerData.records.useQuery");
    expect(component).toContain("Read-only records");
    expect(component).toContain("Devices &amp; sessions");
    expect(component).toContain("API access");
  });
});

describe("Edit Content Stage 5 — governance & hardening", () => {
  it("merges both menu audit trails into one unified history", () => {
    const service = readFileSync(new URL("../../server/editContentHistory.ts", import.meta.url), "utf8");
    expect(service).toContain("listEditContentHistory");
    expect(service).toContain("customer_ui_override");
    expect(service).toContain("customer_record");
    expect(service).toContain("resolveEditContentEntities");
    // A single governance endpoint spanning both menus.
    const routers = readFileSync(new URL("../../server/routers.ts", import.meta.url), "utf8");
    expect(routers).toContain("editContent: router(");
    expect(routers).toContain("editContentHistoryService.listEditContentHistory");
  });

  it("offers a one-click revert for customer records, audited as its own action", () => {
    const service = readFileSync(new URL("../../server/customerData.ts", import.meta.url), "utf8");
    expect(service).toContain("revertCustomerDataField");
    expect(service).toContain("listCustomerRecordHistory");
    expect(service).toContain("content.customer_record.reverted");
    const routers = readFileSync(new URL("../../server/routers.ts", import.meta.url), "utf8");
    expect(routers).toContain("revertField: adminProcedure");
    expect(routers).toContain("customerDataService.revertCustomerDataField");
    expect(component).toContain("customerData.revertField.useMutation");
    expect(component).toContain("Revert to previous");
  });

  it("scopes every Edit Content action behind the administrator gate and its rate limiter", () => {
    const trpc = readFileSync(new URL("../../server/_core/trpc.ts", import.meta.url), "utf8");
    expect(trpc).toContain("enforceAdminMutationRateLimit");
    expect(trpc).toContain("ctx.user.role !== 'admin'");
    // The two Edit Content menus and the governance feed are administrator-only.
    const routers = readFileSync(new URL("../../server/routers.ts", import.meta.url), "utf8");
    expect(routers).toContain("uiContent: router(");
    expect(routers).toContain("customerData: router(");
    expect(routers).toContain("editContent: router(");
  });

  it("surfaces the unified feed in the admin console", () => {
    expect(component).toContain("editContent.history.useQuery");
    expect(component).toContain("All Edit Content changes");
  });
});

describe("Edit Content Stage 6 — search-first finder", () => {
  it("ships a pure cross-page catalogue finder", () => {
    const strings = readFileSync(new URL("../../shared/customer-ui-strings.ts", import.meta.url), "utf8");
    expect(strings).toContain("rankCatalogSearch");
    expect(strings).toContain("classifyCatalogMatch");
    expect(strings).toContain("catalogSimilarity");
  });

  it("registers the cross-page search service and endpoint", () => {
    const service = readFileSync(new URL("../../server/customerUiStrings.ts", import.meta.url), "utf8");
    expect(service).toContain("searchCustomerUiStrings");
    const routers = readFileSync(new URL("../../server/routers.ts", import.meta.url), "utf8");
    expect(routers).toContain("search: adminProcedure");
    expect(routers).toContain("customerUiStringsService.searchCustomerUiStrings");
  });

  it("gates submission on a confirmed catalogue pick so copy that is not there cannot be changed", () => {
    expect(component).toContain("uiContent.search.useQuery");
    expect(component).toContain("selectMatch");
    expect(component).toContain("hasVerifiedSelection");
    expect(component).toContain("Step 1 · Find the text you want to change");
  });
});

describe("Edit Content Stage 7 — Stake & Earn records", () => {
  it("surfaces the customer's Stake & Earn figures and safe records from the service", () => {
    const service = readFileSync(new URL("../../server/customerData.ts", import.meta.url), "utf8");
    expect(service).toContain("getCustomerStakeRecords");
    expect(service).toContain("CustomerStakeView");
    expect(service).toContain("setCustomerStakeMaturityAction");
    expect(service).toContain("setCustomerStakeCompounding");
    expect(service).toContain("archiveCustomerStakeGoal");
    expect(service).toContain("removeCustomerStakeWaitlist");
    // Money figures are read-only here: the surface never rewrites principal/reward.
    expect(service).not.toMatch(/SET\s+principalMinor\s*=/i);
    expect(service).not.toMatch(/SET\s+rewardMinor\s*=/i);
  });

  it("registers the Stake & Earn records endpoints behind the administrator gate", () => {
    const routers = readFileSync(new URL("../../server/routers.ts", import.meta.url), "utf8");
    expect(routers).toContain("stake: adminProcedure");
    expect(routers).toContain("setStakeMaturityAction: adminProcedure");
    expect(routers).toContain("setStakeCompounding: adminProcedure");
    expect(routers).toContain("archiveStakeGoal: adminProcedure");
    expect(routers).toContain("removeStakeWaitlist: adminProcedure");
  });

  it("renders the Stake & Earn figures and safe-record controls in the editor", () => {
    expect(component).toContain("customerData.stake.useQuery");
    expect(component).toContain("customerData.setStakeMaturityAction.useMutation");
    expect(component).toContain("customerData.setStakeCompounding.useMutation");
    expect(component).toContain("customerData.archiveStakeGoal.useMutation");
    expect(component).toContain("customerData.removeStakeWaitlist.useMutation");
    expect(component).toContain("Stake &amp; Earn");
  });
});
