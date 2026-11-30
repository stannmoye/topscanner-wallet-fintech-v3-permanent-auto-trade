import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  TENDER_ADAPTERS,
  listImplementedAdapterKeys,
} from "./registry";
import {
  TENDER_COUNTRY_SOURCES,
  TENDER_SOURCES,
  TENDER_SUPRANATIONAL_SOURCES,
  listTenderCountryCodes,
} from "./source-registry";
import { TENDER_DESK_MAX_ROWS, TENDER_DESK_PER_COUNTRY_ROWS } from "./customerDesk";
import { toIsoAlpha2, toIsoAlpha3, toIsoCountryCode } from "./countries";

/**
 * Stage 11 contract — the 18,000-tender / ~170-country expansion.
 *
 * The owner asked the desk to surface up to ~18,000 tenders and to cover about
 * 170 countries. This is achieved without inventing bespoke national adapters:
 *
 * 1. **Country coverage** — the EU/EEA is completed (the remaining member
 *    states, the EEA states and the neighbouring accession partners) using the
 *    shared per-country `ted_country` adapter, taking the country-source
 *    catalogue from 35 to 51; the two world-wide feeds (EU TED and the World
 *    Bank) remain the broad net, and the country map resolves the full ISO
 *    3166-1 set so a tender naming almost any country still carries its code.
 * 2. **Desk cap** — the read ceiling is raised so the fuller catalogue is
 *    presentable in one read (later taken from 18,000 to 76,000; see the
 *    Stage 13 contract).
 *
 * It pins the registry, the country map breadth, the raised cap, the seed
 * migration and its journal entry.
 */

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

/** Strip comments so negative substring assertions test code, not prose. */
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

const migration = read("../../../drizzle/0133_tender_coverage_expansion.sql");
const migrationCode = stripComments(migration);
const journal = JSON.parse(readFileSync(new URL("../../../drizzle/meta/_journal.json", import.meta.url), "utf8"));

/** The 16 rows Stage 11 adds, each served by the shared per-country EU TED adapter. */
const NEW_TED_SERVED: ReadonlyArray<{ key: string; country: string }> = [
  { key: "be_ted", country: "BE" },
  { key: "it_ted", country: "IT" },
  { key: "fi_ted", country: "FI" },
  { key: "ie_ted", country: "IE" },
  { key: "ee_ted", country: "EE" },
  { key: "lv_ted", country: "LV" },
  { key: "lt_ted", country: "LT" },
  { key: "lu_ted", country: "LU" },
  { key: "mt_ted", country: "MT" },
  { key: "si_ted", country: "SI" },
  { key: "cy_ted", country: "CY" },
  { key: "no_ted", country: "NO" },
  { key: "is_ted", country: "IS" },
  { key: "li_ted", country: "LI" },
  { key: "mk_ted", country: "MK" },
  { key: "md_ted", country: "MD" },
];

describe("Tender Bid Stage 11 — the country-source catalogue is completed (52 countries)", () => {
  it("holds one primary source per covered country, all unique", () => {
    const codes = listTenderCountryCodes();
    expect(codes).toHaveLength(52);
    expect(new Set(codes).size).toBe(52);
    expect(TENDER_COUNTRY_SOURCES).toHaveLength(52);
  });

  it("adds the 16 EU/EEA + partner rows on the shared EU TED adapter", () => {
    for (const { key, country } of NEW_TED_SERVED) {
      const source = TENDER_COUNTRY_SOURCES.find((entry) => entry.key === key);
      expect(source, key).toBeDefined();
      expect(source!.countryCode).toBe(country);
      expect(source!.kind).toBe("government");
      expect(source!.adapter).toBe("ted_country");
    }
  });

  it("keeps every country source routed through a registered adapter", () => {
    const implemented = new Set(listImplementedAdapterKeys());
    for (const source of TENDER_SOURCES) {
      expect(implemented.has(source.adapter), source.adapter).toBe(true);
      expect(TENDER_ADAPTERS[source.adapter], source.adapter).toBeDefined();
    }
    // The shared per-country TED adapter is one adapter behind every TED row.
    expect(TENDER_ADAPTERS.ted_country).toBeDefined();
  });

  it("keeps the world-wide feeds as the broad net", () => {
    const keys = TENDER_SUPRANATIONAL_SOURCES.map((source) => source.key);
    expect(keys).toEqual(["eu_ted", "world_bank", "undp"]);
    expect(TENDER_SOURCES).toHaveLength(55);
  });
});

describe("Tender Bid Stage 11 — the desk cap is raised to 76,000", () => {
  it("bounds a read at 76,000 rows with a per-country floor beneath it", () => {
    expect(TENDER_DESK_MAX_ROWS).toBe(76000);
    expect(TENDER_DESK_PER_COUNTRY_ROWS).toBe(50);
    expect(TENDER_DESK_PER_COUNTRY_ROWS).toBeLessThanOrEqual(TENDER_DESK_MAX_ROWS);
  });
});

describe("Tender Bid Stage 11 — the country map resolves ~170+ countries", () => {
  it("resolves a broad set of ISO country names, each to its own code", () => {
    const names = [
      "Afghanistan", "Albania", "Algeria", "Andorra", "Angola", "Argentina", "Armenia", "Australia",
      "Austria", "Azerbaijan", "Bahamas", "Bahrain", "Bangladesh", "Barbados", "Belarus", "Belgium",
      "Belize", "Benin", "Bhutan", "Bolivia", "Bosnia and Herzegovina", "Botswana", "Brazil", "Brunei",
      "Bulgaria", "Burkina Faso", "Burundi", "Cabo Verde", "Cambodia", "Cameroon", "Canada", "Chad",
      "Chile", "China", "Colombia", "Comoros", "Congo", "Costa Rica", "Croatia", "Cuba", "Cyprus",
      "Czechia", "Denmark", "Djibouti", "Dominica", "Dominican Republic", "Ecuador", "Egypt",
      "El Salvador", "Equatorial Guinea", "Eritrea", "Estonia", "Eswatini", "Ethiopia", "Fiji",
      "Finland", "France", "Gabon", "Gambia", "Georgia", "Germany", "Ghana", "Greece", "Grenada",
      "Guatemala", "Guinea", "Guinea-Bissau", "Guyana", "Haiti", "Honduras", "Hungary", "Iceland",
      "India", "Indonesia", "Iran", "Iraq", "Ireland", "Israel", "Italy", "Jamaica", "Japan", "Jordan",
      "Kazakhstan", "Kenya", "Kiribati", "Kuwait", "Kyrgyzstan", "Laos", "Latvia", "Lebanon", "Lesotho",
      "Liberia", "Libya", "Liechtenstein", "Lithuania", "Luxembourg", "Madagascar", "Malawi", "Malaysia",
      "Maldives", "Mali", "Malta", "Mauritania", "Mauritius", "Mexico", "Moldova", "Monaco", "Mongolia",
      "Montenegro", "Morocco", "Mozambique", "Myanmar", "Namibia", "Nauru", "Nepal", "Netherlands",
      "New Zealand", "Nicaragua", "Niger", "Nigeria", "North Macedonia", "Norway", "Oman", "Pakistan",
      "Palau", "Palestine", "Panama", "Papua New Guinea", "Paraguay", "Peru", "Philippines", "Poland",
      "Portugal", "Qatar", "Romania", "Russia", "Rwanda", "Samoa", "San Marino", "Saudi Arabia",
      "Senegal", "Serbia", "Seychelles", "Sierra Leone", "Singapore", "Slovakia", "Slovenia",
      "Solomon Islands", "Somalia", "South Africa", "South Sudan", "Spain", "Sri Lanka", "Sudan",
      "Suriname", "Sweden", "Switzerland", "Syria", "Taiwan", "Tajikistan", "Tanzania", "Thailand",
      "Timor-Leste", "Togo", "Tonga", "Trinidad and Tobago", "Tunisia", "Turkiye", "Turkmenistan",
      "Tuvalu", "Uganda", "Ukraine", "United Arab Emirates", "United Kingdom", "United States",
      "Uruguay", "Uzbekistan", "Vanuatu", "Venezuela", "Vietnam", "Yemen", "Zambia", "Zimbabwe",
      "Anguilla", "Bermuda", "Cayman Islands", "Faroe Islands", "Gibraltar", "Greenland", "Guam",
      "Hong Kong", "Macao", "Montserrat", "New Caledonia", "Puerto Rico", "Sao Tome and Principe",
      "Marshall Islands", "Micronesia", "Nauru", "Kosovo",
    ];
    const codes = names.map((name) => toIsoCountryCode(name));
    for (let index = 0; index < names.length; index += 1) {
      expect(codes[index], names[index]).not.toBe("");
    }
    expect(new Set(codes).size).toBeGreaterThanOrEqual(170);
  });

  it("resolves the feed aliases the sources actually send", () => {
    expect(toIsoCountryCode("United Kingdom of Great Britain and Northern Ireland")).toBe("GB");
    expect(toIsoCountryCode("Korea Rep")).toBe("KR");
    expect(toIsoCountryCode("Congo Dem Rep")).toBe("CD");
    expect(toIsoCountryCode("West Bank and Gaza")).toBe("PS");
    expect(toIsoCountryCode("Viet Nam")).toBe("VN");
    expect(toIsoCountryCode("Turkiye")).toBe("TR");
    expect(toIsoCountryCode("Cote d'Ivoire")).toBe("CI");
    expect(toIsoCountryCode("India; Sri Lanka")).toBe("IN");
  });

  it("resolves alpha-3 and alpha-2 forms and never guesses an unknown", () => {
    expect(toIsoAlpha2("AUT")).toBe("AT");
    expect(toIsoAlpha2("DEU")).toBe("DE");
    expect(toIsoAlpha2("USA")).toBe("US");
    expect(toIsoAlpha2("SE")).toBe("SE");
    expect(toIsoAlpha3("DE")).toBe("DEU");
    expect(toIsoAlpha3("GB")).toBe("GBR");
    expect(toIsoCountryCode("Atlantis")).toBe("");
    expect(toIsoAlpha2("ZZ")).toBe("ZZ");
    expect(toIsoCountryCode(null)).toBe("");
  });
});

describe("Tender Bid Stage 11 — the seed migration and journal", () => {
  it("seeds the 16 rows idempotently without clobbering admin state", () => {
    expect(migrationCode).toContain("INSERT INTO `tender_sources`");
    expect(migrationCode).toContain("ON DUPLICATE KEY UPDATE");
    for (const { key } of NEW_TED_SERVED) {
      expect(migrationCode).toContain(`('${key}',`);
    }
    // A replay refreshes the descriptive columns only. (Scope to the statement,
    // because the SQL header comment legitimately names the columns it protects.)
    const statement = migrationCode.slice(migrationCode.indexOf("INSERT INTO"));
    expect(statement).toContain("`label` = VALUES(`label`)");
    expect(statement).toContain("`adapter` = VALUES(`adapter`)");
    expect(statement).not.toContain("`enabled`");
    expect(statement).not.toContain("`configJson`");
    expect(statement).not.toContain("health");
  });

  it("registers a forward-only journal entry", () => {
    const tags = (journal.entries as Array<{ tag: string }>).map((entry) => entry.tag);
    expect(tags).toContain("0133_tender_coverage_expansion");
  });
});
