import { describe, expect, it } from "vitest";
import {
  MAX_UI_OVERRIDE_TEXT_LENGTH,
  applyOverrideRule,
  applyOverrideRules,
  cleanOverrideText,
  normalizeCustomerUiOverrideInput,
  ruleAppliesToSection,
  type CustomerUiOverrideRule,
} from "@shared/customer-ui-overrides";
import { CUSTOMER_UI_PAGE_IDS, customerUiPageLabel } from "@shared/customer-ui-pages";
import { MAX_CATALOG_STRING_LENGTH } from "@shared/customer-ui-strings";

const rule = (overrides: Partial<CustomerUiOverrideRule> = {}): CustomerUiOverrideRule => ({
  id: 1,
  scopeType: "section",
  section: "dashboard",
  searchText: "Withdraw funds",
  replaceText: "Cash out",
  matchMode: "contains",
  enabled: true,
  ...overrides,
});

describe("applyOverrideRule", () => {
  it("replaces every occurrence in contains mode", () => {
    expect(applyOverrideRule("Withdraw funds now, then Withdraw funds later", rule())).toBe("Cash out now, then Cash out later");
  });

  it("only replaces an exact trimmed match in exact mode and keeps surrounding whitespace", () => {
    const exact = rule({ matchMode: "exact" });
    expect(applyOverrideRule("  Withdraw funds ", exact)).toBe("  Cash out ");
    expect(applyOverrideRule("Withdraw funds today", exact)).toBe("Withdraw funds today");
  });

  it("matches a live node whose whitespace differs from the normalised catalogue string", () => {
    const exact = rule({ matchMode: "exact", searchText: "Withdraw funds", replaceText: "Cash out" });
    expect(applyOverrideRule("Withdraw\n   funds", exact)).toBe("Cash out");
  });

  it("lands an edit of copy longer than the catalogue cap (the exact case that previously did nothing)", () => {
    // The catalogue stores at most 120 characters, so a long paragraph is capped
    // and the administrator's `exact` rule must still change the whole node.
    const paragraph = "Rewards are generated directly from each trading earnings. Every allocation, reward, release or cancellation is recorded transparently as issued. Returns reflect actual trading , Investment , bidding performance.";
    expect(paragraph.length).toBeGreaterThan(MAX_CATALOG_STRING_LENGTH);
    const capped = paragraph.slice(0, MAX_CATALOG_STRING_LENGTH);
    const exact = rule({ matchMode: "exact", searchText: capped, replaceText: "Configured estimates only." });
    expect(applyOverrideRule(paragraph, exact)).toBe("Configured estimates only.");
  });

  it("does not treat a short search text as a superstring match in exact mode", () => {
    const exact = rule({ matchMode: "exact", searchText: "Withdraw funds", replaceText: "Cash out" });
    expect(applyOverrideRule("Withdraw funds today", exact)).toBe("Withdraw funds today");
  });

  it("leaves the source untouched when disabled or when the search text is empty", () => {
    expect(applyOverrideRule("Withdraw funds", rule({ enabled: false }))).toBe("Withdraw funds");
    expect(applyOverrideRule("Withdraw funds", rule({ searchText: "" }))).toBe("Withdraw funds");
  });

  it("applies rules left to right", () => {
    const first = rule({ id: 1, searchText: "A", replaceText: "B" });
    const second = rule({ id: 2, searchText: "B", replaceText: "C" });
    expect(applyOverrideRules("A", [first, second])).toBe("C");
  });
});

describe("normalizeCustomerUiOverrideInput", () => {
  it("accepts a well-formed page-scoped rule", () => {
    const { value, errors } = normalizeCustomerUiOverrideInput({
      scopeType: "section",
      section: "dashboard",
      searchText: "Withdraw funds",
      replaceText: "Cash out",
      matchMode: "contains",
    });
    expect(errors).toEqual([]);
    expect(value).toEqual({ scopeType: "section", section: "dashboard", searchText: "Withdraw funds", replaceText: "Cash out", matchMode: "contains" });
  });

  it("drops the section for a global rule", () => {
    const { value, errors } = normalizeCustomerUiOverrideInput({ scopeType: "global", section: "dashboard", searchText: "x", replaceText: "y", matchMode: "exact" });
    expect(errors).toEqual([]);
    expect(value.section).toBeNull();
  });

  it("reports a missing page, an unknown page and empty search text", () => {
    expect(normalizeCustomerUiOverrideInput({ scopeType: "section", section: "", searchText: "x", replaceText: "y", matchMode: "contains" }).errors.length).toBeGreaterThan(0);
    expect(normalizeCustomerUiOverrideInput({ scopeType: "section", section: "not-a-page", searchText: "x", replaceText: "y", matchMode: "contains" }).errors.length).toBeGreaterThan(0);
    expect(normalizeCustomerUiOverrideInput({ scopeType: "global", section: null, searchText: "   ", replaceText: "y", matchMode: "contains" }).errors.length).toBeGreaterThan(0);
  });

  it("caps the stored text at the maximum length", () => {
    const long = "a".repeat(MAX_UI_OVERRIDE_TEXT_LENGTH + 50);
    expect(cleanOverrideText(long)).toHaveLength(MAX_UI_OVERRIDE_TEXT_LENGTH);
  });

  it("strips control characters", () => {
    expect(cleanOverrideText("keep\u0000this")).toBe("keepthis");
  });
});

describe("ruleAppliesToSection", () => {
  it("scopes a page rule to its page and a global rule to every page", () => {
    expect(ruleAppliesToSection(rule(), "dashboard")).toBe(true);
    expect(ruleAppliesToSection(rule(), "wallet")).toBe(false);
    expect(ruleAppliesToSection(rule({ scopeType: "global", section: null }), "wallet")).toBe(true);
  });
});

describe("customer page catalogue", () => {
  it("recognises every catalogued page id and resolves its menu title", () => {
    expect(CUSTOMER_UI_PAGE_IDS.has("dashboard")).toBe(true);
    expect(CUSTOMER_UI_PAGE_IDS.has("ip-royalties")).toBe(true);
    expect(customerUiPageLabel("ip-royalties")).toBe("IP Royalties");
    expect(customerUiPageLabel("dashboard")).toBe("Home");
  });
});
