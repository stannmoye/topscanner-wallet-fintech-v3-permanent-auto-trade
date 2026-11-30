import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COUNTRY_OPTIONS, countryName, findCountry, flagFor } from "../shared/country-options";

/**
 * Contract — the customer-desk country selections show a flag and a full country
 * name, never a bare abbreviation.
 *
 * The shared ISO 3166-1 reference must be broad enough that any code a feed,
 * filter or record can carry resolves to a full name; the customer-desk country
 * filters must render that name next to the country's flag.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const customerTender = read("../client/src/components/CustomerTenderBid.tsx");
const customerTreasury = read("../client/src/components/CustomerTreasuryBond.tsx");
const customerIpRoyalties = read("../client/src/components/CustomerIPRoyalties.tsx");
const customerLitigation = read("../client/src/components/CustomerLitigationFunds.tsx");
const customerCooperate = read("../client/src/components/CustomerCooperateDept.tsx");

describe("Country reference — full ISO 3166-1 coverage", () => {
  it("lists the full ISO alpha-2 set plus Kosovo, all unique and well-formed", () => {
    expect(COUNTRY_OPTIONS.length).toBeGreaterThanOrEqual(200);
    const codes = COUNTRY_OPTIONS.map((option) => option.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^[A-Z]{2}$/);
    // Codes that used to be absent and surfaced as a bare abbreviation on the desk.
    for (const code of ["KP", "VA", "XK", "SH", "GS", "AX", "SJ", "EH", "BQ", "CW", "SX", "IM", "JE", "GG"]) {
      expect(codes).toContain(code);
    }
  });

  it("completes an abbreviated code to its full English name", () => {
    expect(findCountry("PY")?.name).toBe("Paraguay");
    expect(findCountry("us")?.name).toBe("United States");
    expect(countryName("PY")).toBe("Paraguay");
    expect(countryName("Saint Kitts and Nevis")).toBe("Saint Kitts and Nevis");
    expect(countryName("")).toBe("—");
    expect(countryName(undefined)).toBe("—");
  });

  it("derives the flag emoji from the code", () => {
    expect(flagFor("PY")).toBe(String.fromCodePoint(0x1f1f5, 0x1f1fe));
    expect(flagFor("us")).toBe(String.fromCodePoint(0x1f1fa, 0x1f1f8));
    expect(flagFor("")).toBe("🏳️");
  });
});

describe("Customer-desk country selections — flag + full name", () => {
  it("shows the flag and full name in the tender country filter", () => {
    expect(customerTender).toContain('import { countryName, flagFor } from "@shared/country-options";');
    expect(customerTender).toContain("countryLabel = (code: string) => countryName(code)");
    expect(customerTender).toContain("${flagFor(code)} ${countryLabel(code)}");
    expect(customerTender).not.toContain("COUNTRY_NAMES");
  });

  it("shows the flag and full name in the other customer country selections", () => {
    for (const ui of [customerTreasury, customerIpRoyalties, customerLitigation, customerCooperate]) {
      expect(ui).toContain('import { findCountry, flagFor } from "@shared/country-options";');
      expect(ui).toContain("${flagFor(code)} ${findCountry(code)?.name || name || code}");
    }
  });
});
