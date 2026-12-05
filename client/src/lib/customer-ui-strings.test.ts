import { describe, expect, it } from "vitest";
import {
  MAX_CATALOG_STRING_LENGTH,
  MAX_CATALOG_STRINGS_PER_SECTION,
  catalogSimilarity,
  classifyCatalogMatch,
  isCatalogableCustomerUiString,
  normalizeCatalogString,
  rankCatalogSearch,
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

describe("classifyCatalogMatch", () => {
  it("classifies exact, contains and no match, case-insensitively", () => {
    expect(classifyCatalogMatch("Withdraw funds", "Withdraw funds")).toBe("exact");
    expect(classifyCatalogMatch("withdraw", "Withdraw funds")).toBe("contains");
    expect(classifyCatalogMatch("zzz", "Withdraw funds")).toBeNull();
  });
});

describe("catalogSimilarity", () => {
  it("scores near-misses highly and unrelated text lowly", () => {
    expect(catalogSimilarity("Withdrw funds", "Withdraw funds")).toBeGreaterThan(0.8);
    expect(catalogSimilarity("Withdraw funds", "IP Royalties")).toBeLessThan(0.4);
  });
});

describe("rankCatalogSearch", () => {
  const candidates = [
    { section: "dashboard", stringText: "Total portfolio", seenCount: 1, lastSeenAt: "" },
    { section: "withdraw", stringText: "Withdraw funds", seenCount: 3, lastSeenAt: "" },
    { section: "wallet", stringText: "Withdraw funds instantly", seenCount: 1, lastSeenAt: "" },
    { section: "faqs", stringText: "Withdraw funds fee", seenCount: 1, lastSeenAt: "" },
  ];

  it("ranks the exact page before pages that contain the text", () => {
    const results = rankCatalogSearch("Withdraw funds", candidates);
    expect(results[0]).toMatchObject({ section: "withdraw", stringText: "Withdraw funds", matchType: "exact" });
    expect(results.map((match) => match.matchType)).toEqual(["exact", "contains", "contains"]);
  });

  it("offers the closest page when the query is mistyped", () => {
    const results = rankCatalogSearch("Withdrw funds", candidates);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]).toMatchObject({ section: "withdraw", stringText: "Withdraw funds", matchType: "close" });
  });

  it("returns nothing for an empty query", () => {
    expect(rankCatalogSearch("", candidates)).toEqual([]);
  });
});
