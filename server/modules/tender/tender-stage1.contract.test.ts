import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  TENDER_COUNTRY_SOURCES,
  TENDER_SOURCES,
  TENDER_SUPRANATIONAL_SOURCES,
  getTenderSource,
  listTenderCountryCodes,
} from "./source-registry";
import { TENDER_BID_STATUSES, TENDER_SOURCE_KINDS, TENDER_STATUSES } from "./provider";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

const schema = read("../../../drizzle/schema.ts");
const providerSource = read("./provider.ts");
const migration = read("../../../drizzle/0125_tender_bid.sql");
const expansionMigration = read("../../../drizzle/0127_tender_expansion.sql");
const countryExpansionMigration = read("../../../drizzle/0129_tender_country_expansion.sql");
const coverageExpansionMigration = read("../../../drizzle/0133_tender_coverage_expansion.sql");
const supranationalExpansionMigration = read("../../../drizzle/0134_tender_supranational_expansion.sql");
const paraguayExpansionMigration = read("../../../drizzle/0136_tender_paraguay_expansion.sql");
const journal = JSON.parse(read("../../../drizzle/meta/_journal.json"));

const NEW_TABLES = ["tender_sources", "tenders", "tender_field_history", "tender_bids", "tender_bid_events"] as const;

describe("Tender Bid Stage 1 — source registry", () => {
  it("covers exactly the 52 working countries", () => {
    // 26 national sources (14 originals + 11 stage-8 + Paraguay in stage 14) + 26
    // EU TED-served sources (10 stage-9 + 16 stage-11 EU/EEA + partners). The 25
    // national portals that never produced a tender were removed by
    // `drizzle/0130_tender_source_cleanup.sql`.
    expect(TENDER_COUNTRY_SOURCES).toHaveLength(52);
    expect(listTenderCountryCodes()).toEqual([
      "US", "GB", "CA", "DE", "FR", "NL", "ES", "PL", "DK", "CH",
      "AU", "KE", "ZA", "GH",
      "UA", "BR", "CL", "CO", "KR", "KZ", "JP", "PH", "VN", "BD", "PK",
      "AT", "SE", "PT", "GR", "CZ", "SK", "HU", "RO", "BG", "HR",
      "BE", "IT", "FI", "IE", "EE", "LV", "LT", "LU", "MT", "SI", "CY",
      "NO", "IS", "LI", "MK", "MD",
      "PY",
    ]);
    expect(new Set(listTenderCountryCodes()).size).toBe(52);
  });

  it("keeps registry keys unique and every definition well-formed", () => {
    const keys = TENDER_SOURCES.map((source) => source.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const source of TENDER_SOURCES) {
      expect(source.key).toMatch(/^[a-z0-9_]+$/);
      expect(source.label.length).toBeGreaterThan(0);
      expect(source.adapter.length).toBeGreaterThan(0);
      expect(TENDER_SOURCE_KINDS).toContain(source.kind);
      expect(source.countryCode === "" || /^[A-Z]{2}$/.test(source.countryCode)).toBe(true);
    }
  });

  it("includes both government and private sources", () => {
    const kinds = new Set(TENDER_SOURCES.map((source) => source.kind));
    expect(kinds.has("government")).toBe(true);
    expect(kinds.has("private")).toBe(true);
    expect(TENDER_SUPRANATIONAL_SOURCES.length).toBeGreaterThan(0);
  });

  it("resolves a source by key and no unknown key", () => {
    expect(getTenderSource("sam_gov")?.countryCode).toBe("US");
    expect(getTenderSource("does_not_exist")).toBeUndefined();
  });
});

describe("Tender Bid Stage 1 — Drizzle schema", () => {
  it("declares every tender table", () => {
    for (const table of NEW_TABLES) {
      expect(schema).toContain(`mysqlTable("${table}"`);
    }
  });

  it("stores money as integer USD minor units", () => {
    for (const column of [
      '"contractAmountMinor"',
      '"contractAmountUsdMinor"',
      '"qualificationAmountUsdMinor"',
      '"chargeAmountUsdMinor"',
    ]) {
      expect(schema).toContain(`bigint(${column}, { mode: "number" })`);
    }
  });

  it("enforces the key uniqueness that makes ingestion and bidding idempotent", () => {
    expect(schema).toContain('uniqueIndex("tender_sources_key_uq")');
    expect(schema).toContain('uniqueIndex("tenders_source_external_uq")');
    expect(schema).toContain('uniqueIndex("tender_bids_user_tender_uq")');
    expect(schema).toContain('uniqueIndex("tender_bids_idempotency_uq")');
  });

  it("uses the model enums the flow depends on", () => {
    expect(TENDER_STATUSES).toEqual(["upcoming", "open", "closing", "closed", "awarded"]);
    expect(TENDER_BID_STATUSES).toEqual(["placed", "charge_pending", "charged", "won", "lost", "cancelled"]);
  });
});

describe("Tender Bid Stage 1 — migration and journal", () => {
  it("is idempotent and additive", () => {
    expect(migration).toContain("Idempotent and additive, so it is safe to replay.");
    for (const table of NEW_TABLES) {
      expect(migration).toContain(`CREATE TABLE IF NOT EXISTS \`${table}\``);
    }
    expect(migration).toContain("ON DUPLICATE KEY UPDATE");
  });

  it("seeds every registry source", () => {
    // New sources are added by their own forward-only migration, never by editing
    // an applied one, so the seed spans 0125 (stage 1) plus 0127 (stage 8) plus
    // 0129 (stage 9 EU/EEA expansion) plus 0133 (stage 11 EU/EEA + partners) plus
    // 0134 (the UNDP supranational feed) plus 0136 (stage 14 Paraguay).
    const seedSql = `${migration}\n${expansionMigration}\n${countryExpansionMigration}\n${coverageExpansionMigration}\n${supranationalExpansionMigration}\n${paraguayExpansionMigration}`;
    for (const source of TENDER_SOURCES) {
      expect(seedSql).toContain(`('${source.key}', '${source.label}', '${source.countryCode}', '${source.kind}', '${source.adapter}')`);
    }
  });

  it("removes the sources that never delivered a tender", () => {
    // The 28 sources verified never to produce a tender were dropped from the
    // registry and deleted by the cleanup migration, so they cannot reappear in
    // the admin health view. They are still present in the historical seeds, which
    // is why the cleanup exists.
    const cleanup = read("../../../drizzle/0130_tender_source_cleanup.sql");
    const REMOVED_KEYS = [
      "be_enotification", "it_anac", "fi_hilma", "ie_etenders", "no_doffin",
      "in_cppp", "ng_nocopo", "ae_etimad", "sa_etimad", "cn_ccgp", "id_spse",
      "eg_etenders", "et_egp", "ge_procurement", "lk_treasury", "ma_marchespublics",
      "md_mtender", "mx_comprasmx", "np_bolpatra", "pe_oece", "rs_portal",
      "tn_tuneps", "tr_ekap", "tz_nest", "ug_gpp", "ungm", "afdb", "adb",
    ];
    const registryKeys = TENDER_SOURCES.map((source) => source.key);
    for (const key of REMOVED_KEYS) {
      expect(registryKeys).not.toContain(key);
      expect(cleanup).toContain(`'${key}'`);
    }
    expect(cleanup).toContain("DELETE FROM `tender_sources`");
  });

  it("appends a strictly-increasing forward journal entry", () => {
    const entries = journal.entries as Array<{ tag: string; when: number }>;
    const entry = entries.find((item) => item.tag === "0125_tender_bid");
    expect(entry).toBeDefined();
    expect(entry!.when).toBeGreaterThan(entries[entries.indexOf(entry!) - 1].when);
    const previousLast = entries.filter((item) => item.when < entry!.when).at(-1);
    expect(previousLast?.tag).toBe("0121_device_details");
    // Later tender stages may append newer migrations, so assert the tender
    // migration was appended immediately after the then-last entry rather than
    // pinning it as the global last.
    expect(entries.indexOf(entry!)).toBe(entries.indexOf(previousLast!) + 1);
  });
});

describe("Tender Bid Stage 1 — provider contract", () => {
  it("exports the provider interface and normalised model", () => {
    expect(providerSource).toContain("export interface TenderProvider");
    expect(providerSource).toContain("export type NormalizedTender");
    for (const field of [
      "externalId",
      "countryCode",
      "title",
      "buyer",
      "industry",
      "tenderType",
      "procedure",
      "contractAmountMinor",
      "contractCurrency",
      "bidOpenAt",
      "bidCloseAt",
      "payoutAt",
      "publishedAt",
      "summary",
      "descriptionText",
      "documents",
      "sourceUrl",
      "raw",
    ]) {
      expect(providerSource).toContain(field);
    }
    expect(providerSource).toContain("fetch(params: TenderFetchParams): Promise<RawTenderPage>");
  });
});
