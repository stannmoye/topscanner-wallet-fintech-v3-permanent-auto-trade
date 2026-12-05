import { describe, expect, it } from "vitest";
import {
  MAX_CATALOG_STRING_LENGTH,
  MAX_CATALOG_STRINGS_PER_SECTION,
  isCatalogableCustomerUiString,
  normalizeCatalogString,
  sanitizeCustomerUiStrings,
} from "@shared/customer-ui-strings";

// The catalogue the customer portal reports to the administrator editor must be
// de-identified interface copy only: no balances, ids, e-mail addresses or URLs.

describe("normalizeCatalogString", () => {
  it("collapses whitespace and trims", () => {
    expect(normalizeCatalogString("  Hello   world \n again ")).toBe("Hello world again");
  });

  it("caps the length", () => {
    const long = "word ".repeat(80);
    expect(normalizeCatalogString(long).length).toBe(MAX_CATALOG_STRING_LENGTH);
  });
});

describe("isCatalogableCustomerUiString", () => {
  it("accepts ordinary interface copy", () => {
    expect(isCatalogableCustomerUiString("Withdraw funds")).toBe(true);
    expect(isCatalogableCustomerUiString("IP Royalties")).toBe(true);
    expect(isCatalogableCustomerUiString("Hi")).toBe(true);
  });

  it("rejects too-short values and non-strings", () => {
    expect(isCatalogableCustomerUiString("A")).toBe(false);
    expect(isCatalogableCustomerUiString("")).toBe(false);
    expect(isCatalogableCustomerUiString(undefined)).toBe(false);
  });

  it("rejects numbers, money and identifiers", () => {
    expect(isCatalogableCustomerUiString("Balance 1,200")).toBe(false);
    expect(isCatalogableCustomerUiString("$100")).toBe(false);
    expect(isCatalogableCustomerUiString("Total €")).toBe(false);
    expect(isCatalogableCustomerUiString("ref 88")).toBe(false);
  });

  it("rejects e-mail addresses and URLs", () => {
    expect(isCatalogableCustomerUiString("hi@example.com")).toBe(false);
    expect(isCatalogableCustomerUiString("https://example.com/path")).toBe(false);
    expect(isCatalogableCustomerUiString("www.example.com")).toBe(false);
  });
});

describe("sanitizeCustomerUiStrings", () => {
  it("returns an empty array for non-array input", () => {
    expect(sanitizeCustomerUiStrings(null)).toEqual([]);
    expect(sanitizeCustomerUiStrings("Withdraw funds")).toEqual([]);
  });

  it("filters, normalises and de-duplicates", () => {
    const result = sanitizeCustomerUiStrings([
      "  Withdraw   funds ",
      "Withdraw funds",
      "Balance $5",
      "IP Royalties",
      "A",
    ]);
    expect(result).toEqual(["Withdraw funds", "IP Royalties"]);
  });

  it("caps the number of strings per page", () => {
    const letter = (n: number) => String.fromCharCode(97 + (n % 26));
    const many = Array.from({ length: MAX_CATALOG_STRINGS_PER_SECTION + 50 }, (_, i) => `${letter(i)}${letter(Math.floor(i / 26))}label`);
    const result = sanitizeCustomerUiStrings(many);
    expect(result.length).toBe(MAX_CATALOG_STRINGS_PER_SECTION);
  });
});
