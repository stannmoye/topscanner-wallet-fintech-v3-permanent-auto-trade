import { describe, expect, it } from "vitest";
import {
  CUSTOMER_DATA_FIELDS,
  customerDataField,
  isCustomerDataField,
  normalizeCustomerDataFieldValue,
} from "@shared/customer-data-fields";

// The customer database editor may only touch the allow-listed safe records;
// every value is validated fail-closed before it is stored.

describe("customer data field allow-list", () => {
  it("resolves known fields and rejects unknown ones", () => {
    expect(isCustomerDataField("profile.telephone")).toBe(true);
    expect(isCustomerDataField("controls.accountStatus")).toBe(true);
    expect(customerDataField("preferences.tradingCurrency")?.store).toBe("preferences");
    expect(isCustomerDataField("wallet.balance")).toBe(false);
    expect(isCustomerDataField("profile.unknown")).toBe(false);
  });

  it("never exposes money or ledger fields", () => {
    const keys = CUSTOMER_DATA_FIELDS.map((field) => field.key).join(" ");
    expect(keys).not.toMatch(/balance|ledger|wallet\.|amount|minor/i);
  });

  it("gives every field a label and a store", () => {
    for (const field of CUSTOMER_DATA_FIELDS) {
      expect(field.label.length).toBeGreaterThan(0);
      expect(["profile", "controls", "preferences"]).toContain(field.store);
    }
  });
});

describe("normalizeCustomerDataFieldValue", () => {
  const text = customerDataField("profile.telephone")!;
  const bool = customerDataField("controls.kycRequired")!;
  const status = customerDataField("controls.accountStatus")!;
  const list = customerDataField("controls.companyCountryRestrictions")!;

  it("trims text and rejects values past the length limit", () => {
    expect(normalizeCustomerDataFieldValue(text, "  +44 7000 000000 ")).toEqual({ ok: true, value: "+44 7000 000000" });
    expect(normalizeCustomerDataFieldValue(text, "x".repeat(41)).ok).toBe(false);
  });

  it("coerces booleans and rejects anything else", () => {
    expect(normalizeCustomerDataFieldValue(bool, true)).toEqual({ ok: true, value: true });
    expect(normalizeCustomerDataFieldValue(bool, "false")).toEqual({ ok: true, value: false });
    expect(normalizeCustomerDataFieldValue(bool, "maybe").ok).toBe(false);
  });

  it("only accepts enum options", () => {
    expect(normalizeCustomerDataFieldValue(status, "suspended")).toEqual({ ok: true, value: "suspended" });
    expect(normalizeCustomerDataFieldValue(status, "deleted").ok).toBe(false);
  });

  it("parses and de-duplicates string lists", () => {
    expect(normalizeCustomerDataFieldValue(list, "US, CA , US\nGB")).toEqual({ ok: true, value: ["US", "CA", "GB"] });
    expect(normalizeCustomerDataFieldValue(list, ["NG", "NG"])).toEqual({ ok: true, value: ["NG"] });
  });
});
