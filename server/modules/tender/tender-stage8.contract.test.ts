import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TENDER_ADAPTERS, listImplementedAdapterKeys, resolveTenderAdapter } from "./registry";
import { TENDER_COUNTRY_SOURCES, getTenderSource } from "./source-registry";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");
const journal = JSON.parse(read("../../../drizzle/meta/_journal.json")) as {
  entries: Array<{ idx: number; when: number; tag: string }>;
};

/**
 * The stage-8 countries whose source still delivers tenders, with the source key
 * and adapter for each. The other 16 stage-8 portals exposed no usable API and
 * never produced a tender, so they were removed by
 * `drizzle/0130_tender_source_cleanup.sql`.
 */
const EXPANDED_SOURCES: Array<{ country: string; key: string; adapter: string }> = [
  { country: "UA", key: "ua_prozorro", adapter: "prozorro" },
  { country: "BR", key: "br_pncp", adapter: "pncp" },
  { country: "CL", key: "cl_mercado_publico", adapter: "mercado_publico" },
  { country: "CO", key: "co_secop_ii", adapter: "secop_ii" },
  { country: "KR", key: "kr_koneps", adapter: "koneps" },
  { country: "KZ", key: "kz_goszakup", adapter: "goszakup" },
  { country: "JP", key: "jp_kkj", adapter: "kkj" },
  { country: "PH", key: "ph_philgeps", adapter: "philgeps" },
  { country: "VN", key: "vn_muasamcong", adapter: "muasamcong" },
  { country: "BD", key: "bd_eprocure", adapter: "eprocure_bd" },
  { country: "PK", key: "pk_epms", adapter: "pakistan_epms" },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Tender Bid Stage 8 — expanded country catalogue", () => {
  it("registers an adapter for every retained stage-8 country", () => {
    for (const { country, key, adapter } of EXPANDED_SOURCES) {
      const source = getTenderSource(key);
      expect(source, key).toBeDefined();
      expect(source!.countryCode).toBe(country);
      expect(source!.kind).toBe("government");
      expect(source!.adapter).toBe(adapter);

      const resolved = resolveTenderAdapter(adapter);
      expect(resolved, adapter).toBeDefined();
      expect(typeof resolved!.provider.fetch).toBe("function");
      expect(typeof resolved!.normalise).toBe("function");
      expect(resolved!.provider.countryCode).toBe(country);
      expect(resolved!.provider.kind).toBe("government");
      expect(resolved!.provider.key).toBe(adapter);
    }
  });

  it("keeps every retained stage-8 country and the 10 stage-9 EU/EEA countries in the catalogue", () => {
    const codes = TENDER_COUNTRY_SOURCES.map((source) => source.countryCode);
    // Stage 11 completed EU/EEA coverage, taking the catalogue to 51 countries.
    expect(codes).toHaveLength(51);
    expect(new Set(codes).size).toBe(51);
    for (const { country } of EXPANDED_SOURCES) {
      expect(codes.filter((code) => code === country)).toHaveLength(1);
    }
  });

  it("registers every expanded adapter key against a real module", () => {
    const implemented = new Set(listImplementedAdapterKeys());
    for (const { adapter } of EXPANDED_SOURCES) {
      expect(implemented.has(adapter), adapter).toBe(true);
      expect(TENDER_ADAPTERS[adapter]).toBeDefined();
    }
  });

  it("grounds every retained expanded adapter in a real, documented endpoint (nothing fabricated)", () => {
    const endpoints: Record<string, string> = {
      "adapters/prozorro.ts": "https://public-api.prozorro.gov.ua/api/2.5/tenders",
      "adapters/pncp.ts": "https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao",
      "adapters/mercado-publico.ts": "https://api.mercadopublico.cl/servicios/v1/publico/licitaciones.json",
      "adapters/secop-ii.ts": "https://www.datos.gov.co/resource/p6dx-8zbt.json",
      "adapters/koneps.ts": "https://apis.data.go.kr/1230000/ad/BidPublicInfoService/getBidPblancListInfoThng",
      "adapters/goszakup.ts": "https://ows.goszakup.gov.kz/v2/ocds",
      "adapters/kkj.ts": "https://www.kkj.go.jp/s/",
      "adapters/philgeps.ts": "https://notices.philgeps.gov.ph/",
      "adapters/muasamcong.ts": "https://muasamcong.mof.gov.vn/",
      "adapters/eprocure-bd.ts": "https://www.eprocure.gov.bd/resources/common/StdTenderSearch.jsp?h=t",
      "adapters/pakistan-epms.ts": "https://epms.ppra.gov.pk/public/tenders/active-tenders",
    };
    for (const [file, url] of Object.entries(endpoints)) {
      expect(read(file), file).toContain(url);
    }
  });

  it("seeds the expanded sources and appends a strictly-increasing migration", () => {
    const sql = read("../../../drizzle/0127_tender_expansion.sql");
    for (const { country, key, adapter } of EXPANDED_SOURCES) {
      const source = getTenderSource(key)!;
      expect(sql).toContain(`('${key}', '${source.label}', '${country}', 'government', '${adapter}')`);
    }
    expect(sql).toContain("ON DUPLICATE KEY UPDATE");
    const entry = journal.entries.find((item) => item.tag === "0127_tender_expansion")!;
    expect(entry).toBeDefined();
    const previousLast = journal.entries.filter((item) => item.when < entry.when).at(-1);
    expect(previousLast?.tag).toBe("0126_tender_admin_corrections");
    // Later tender stages may append newer migrations (e.g. the weekly ingest
    // cadence), so assert this migration was appended immediately after the
    // then-last entry rather than pinning it as the global last.
    expect(journal.entries.indexOf(entry)).toBe(journal.entries.indexOf(previousLast!) + 1);
    expect(entry.idx).toBe(journal.entries.indexOf(entry));
    expect(entry.when).toBeGreaterThan(previousLast!.when);
  });
});
