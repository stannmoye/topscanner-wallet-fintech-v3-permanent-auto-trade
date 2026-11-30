import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PARAGUAY_DNCP_SEARCH_URL,
  fetchParaguayDncpPage,
  formatParaguayDay,
  normaliseParaguayDncpRecord,
  paraguayDncpProvider,
  readParaguayRecords,
  resolveParaguayWindow,
} from "./adapters/paraguay-dncp";
import { TENDER_ADAPTERS, listImplementedAdapterKeys } from "./registry";
import { TENDER_COUNTRY_SOURCES } from "./source-registry";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

/**
 * Stage 14 contract — the Paraguay DNCP country feed.
 *
 * Paraguay's Contrataciones Abiertas portal exposes a keyless, paged OCDS search
 * API (`search/processes`) that returns the current published processes inside a
 * bounded publication window. The adapter reads each record's `compiledRelease`,
 * resolves the notice page from the tender id and fails closed when a process
 * carries no usable identity. It is verified live: the endpoint answers HTTP 200
 * and returns a paged record set with a documented Swagger contract.
 *
 * The fixture is the real `compiledRelease` shape returned by the live endpoint.
 */

const FIXTURE: Record<string, unknown> = {
  tender: {
    id: "1f165872-beac-6cd8-8db5-a99a6fda007a",
    coveredBy: ["ad_referendum"],
    title: "ADQUISICION DE UNIFORMES PARA LA POLICIA MUNICIPAL DE TRANSITO. CONTRATO ABIERTO. AD REFERENDUM",
    statusDetails: "En Convocatoria (Abierta)",
    mainProcurementCategoryDetails: "Bienes - Ropas, Maletas y Productos de Aseo Personal",
    tenderPeriod: {
      startDate: "2026-11-25T11:40:57-04:00",
      endDate: "2026-12-09T07:30:00-04:00",
      durationInDays: 13,
    },
    procurementMethodDetails: "Menor cuantia nacional",
    procuringEntity: { id: "DNCP-SICP-CODE-118", name: "Municipalidad de San Lorenzo" },
  },
  ocid: "ocds-03ad3f-490301-1",
  date: "2026-11-27T15:06:22-04:00",
  buyer: { id: "DNCP-SICP-CODE-118", name: "Municipalidad de San Lorenzo" },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Tender Bid Stage 14 — the Paraguay DNCP adapter reads the OCDS search feed", () => {
  it("reads each record's compiled release and skips a record without one", () => {
    const payload = {
      records: [
        { ocid: "ocds-03ad3f-490301-1", compiledRelease: FIXTURE },
        { ocid: "ocds-03ad3f-490301-2", compiledRelease: { ...FIXTURE, ocid: "ocds-03ad3f-490301-2" } },
        { ocid: "ocds-03ad3f-490301-3" },
      ],
    };
    const rows = readParaguayRecords(payload);
    expect(rows).toHaveLength(2);
    expect(readParaguayRecords(null)).toEqual([]);
    expect(readParaguayRecords({ records: "not an array" })).toEqual([]);
  });

  it("normalises a compiled release, keying on the tender id and never inventing an amount", () => {
    const tender = normaliseParaguayDncpRecord(FIXTURE);
    expect(tender).not.toBeNull();
    expect(tender!.externalId).toBe("1f165872-beac-6cd8-8db5-a99a6fda007a");
    expect(tender!.countryCode).toBe("PY");
    expect(tender!.title).toContain("ADQUISICION DE UNIFORMES");
    expect(tender!.buyer).toBe("Municipalidad de San Lorenzo");
    expect(tender!.procedure).toBe("Menor cuantia nacional");
    expect(tender!.tenderType).toBe("Bienes - Ropas, Maletas y Productos de Aseo Personal");
    // The search feed's compiled release carries no value block: the amount stays null.
    expect(tender!.contractAmountMinor).toBeNull();
    expect(tender!.contractCurrency).toBeNull();
    expect(tender!.bidOpenAt).toBe("2026-11-25T15:40:57.000Z");
    expect(tender!.bidCloseAt).toBe("2026-12-09T11:30:00.000Z");
    expect(tender!.publishedAt).toBe("2026-11-27T19:06:22.000Z");
    expect(tender!.sourceUrl).toBe(
      "https://www.contrataciones.gov.py/licitaciones/convocatoria/1f165872-beac-6cd8-8db5-a99a6fda007a.html",
    );
  });

  it("fails closed when a process carries no tender id to build a notice link from", () => {
    const withoutId = { ocid: "ocds-03ad3f-490301-9", date: "2026-11-27T15:06:22-04:00" };
    expect(normaliseParaguayDncpRecord(withoutId)).toBeNull();
  });

  it("bounds the publication window and defaults to the most recent 30 days", () => {
    const now = new Date(Date.UTC(2026, 10, 30, 12, 0, 0));
    expect(formatParaguayDay(now)).toBe("2026-11-30");
    expect(resolveParaguayWindow(undefined, now)).toEqual({ fechaDesde: "2026-10-31", fechaHasta: "2026-11-30" });
    // A newer `since` narrows the window instead of being ignored.
    const since = new Date(Date.UTC(2026, 10, 20, 0, 0, 0));
    expect(resolveParaguayWindow(since, now)).toEqual({ fechaDesde: "2026-11-20", fechaHasta: "2026-11-30" });
  });

  it("pages the search endpoint against a bounded window and stops on the last page", async () => {
    const urls: string[] = [];
    const bodies = [
      { records: [{ compiledRelease: FIXTURE }], pagination: { current_page: 1, total_pages: 3, items_per_page: 50, total_items: 120 } },
      { records: [{ compiledRelease: FIXTURE }], pagination: { current_page: 3, total_pages: 3, items_per_page: 50, total_items: 120 } },
      { records: [], pagination: { current_page: 1, total_pages: 0, items_per_page: 50, total_items: 0 } },
    ];
    let call = 0;
    vi.stubGlobal("fetch", (input: unknown) => {
      urls.push(String(input));
      const body = bodies[Math.min(call++, bodies.length - 1)];
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));
    });

    const first = await fetchParaguayDncpPage({});
    expect(first.items).toHaveLength(1);
    expect(first.nextCursor).toBe("2");
    expect(urls[0]).toContain("tipo_fecha=publicacion_llamado");
    expect(urls[0]).toContain("items_per_page=50");
    expect(urls[0]).toContain("page=1");
    expect(urls[0]).toContain("fecha_desde=");
    expect(urls[0]).toContain("fecha_hasta=");

    const last = await fetchParaguayDncpPage({ cursor: "3" });
    expect(last.nextCursor).toBeNull();
    expect(urls[1]).toContain("page=3");

    const empty = await fetchParaguayDncpPage({ cursor: "1" });
    expect(empty.items).toHaveLength(0);
    expect(empty.nextCursor).toBeNull();
  });
});

describe("Tender Bid Stage 14 — the Paraguay DNCP feed is registered and seeded", () => {
  it("registers the adapter and the country source row", () => {
    expect(listImplementedAdapterKeys()).toContain("paraguay_dncp");
    expect(paraguayDncpProvider.key).toBe("paraguay_dncp");
    expect(paraguayDncpProvider.countryCode).toBe("PY");
    expect(paraguayDncpProvider.kind).toBe("government");
    expect(TENDER_ADAPTERS.paraguay_dncp).toBeDefined();
    expect(typeof TENDER_ADAPTERS.paraguay_dncp.provider.fetch).toBe("function");
    expect(TENDER_ADAPTERS.paraguay_dncp.provider.countryCode).toBe("PY");

    const source = TENDER_COUNTRY_SOURCES.find((entry) => entry.key === "py_dncp");
    expect(source).toBeDefined();
    expect(source!.countryCode).toBe("PY");
    expect(source!.kind).toBe("government");
    expect(source!.adapter).toBe("paraguay_dncp");
  });

  it("seeds the row with a forward migration and journal entry", () => {
    const migration = read("../../../drizzle/0136_tender_paraguay_expansion.sql");
    expect(migration).toContain("INSERT INTO `tender_sources`");
    expect(migration).toContain("('py_dncp', 'Contrataciones Abiertas DNCP (Paraguay)', 'PY', 'government', 'paraguay_dncp')");
    expect(migration).toContain("ON DUPLICATE KEY UPDATE");

    const journal = JSON.parse(read("../../../drizzle/meta/_journal.json")) as {
      entries: Array<{ idx: number; tag: string; when: number }>;
    };
    const entry = journal.entries.find((item) => item.tag === "0136_tender_paraguay_expansion");
    expect(entry).toBeDefined();
    expect(entry!.idx).toBe(100);
    expect(entry!.when).toBeGreaterThan(journal.entries[journal.entries.indexOf(entry!) - 1].when);
  });

  it("grounds the adapter in the real, documented endpoint", () => {
    expect(read("./adapters/paraguay-dncp.ts")).toContain(PARAGUAY_DNCP_SEARCH_URL);
    expect(PARAGUAY_DNCP_SEARCH_URL).toBe("https://www.contrataciones.gov.py/datos/api/v3/doc/search/processes");
  });
});
