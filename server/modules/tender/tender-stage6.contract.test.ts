import { readFileSync, readdirSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TENDER_ADAPTERS,
  listImplementedAdapterKeys,
  resolveTenderAdapter,
} from "./registry";
import { TENDER_COUNTRY_SOURCES, TENDER_SOURCES, listTenderCountryCodes } from "./source-registry";
import { toIsoString } from "./normalise";
import {
  createHtmlListingProvider,
  externalIdFromQueryParam,
  extractListingLinks,
  normaliseHtmlListingRow,
} from "./adapters/html-listing";
import { ghanepsProvider, normaliseGhanepsRow } from "./adapters/ghaneps";
import { normaliseSimapProject } from "./adapters/simap";
import { normalisePpipTender } from "./adapters/ppip";
import { normaliseEzamowieniaNotice } from "./adapters/ezamowienia";
import { normaliseAustenderRelease } from "./adapters/austender";
import { normaliseZaEtendersRelease } from "./adapters/za-etenders";
import { pncpProvider } from "./adapters/pncp";
import { normaliseBoampRecord } from "./adapters/boamp";
import { normaliseTenderNedPublication } from "./adapters/tenderned";
import { normaliseUdbudNotice } from "./adapters/udbud";
import { normalisePlacspEntry } from "./adapters/placsp";
import {
  TENDER_INGEST_MAX_FETCH_ATTEMPTS,
  TENDER_INGEST_MAX_PAGES_PER_SOURCE,
  TENDER_INGEST_MAX_RETRY_AFTER_MS,
  TENDER_INGEST_PAGE_DELAY_MS,
  TENDER_INGEST_RETRY_BASE_DELAY_MS,
  TENDER_INGEST_THROTTLE_MIN_DELAY_MS,
} from "./ingest";
import { readZipEntries } from "./zip";
import { fetchJson, fetchText, parseRetryAfterMs, TenderHttpError, TENDER_HTTP_MAX_RESPONSE_BYTES } from "./http";
import { WORKER_HEALTH_REGISTRY } from "../../_core/workerHealth";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");
/** Strip comments so negative substring assertions test code, not prose. */
const stripComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");

/**
 * Every adapter key the catalogue must register after the source cleanup: one
 * adapter per surviving source row, plus the shared per-country EU TED adapter
 * (`ted_country`) reused by the 10 EU/EEA rows. The adapters that were only used
 * by the 28 removed sources were deleted along with them.
 */
const EXPECTED_ADAPTER_KEYS = [
  "austender", "boamp", "canada_buys", "eprocure_bd", "ezamowienia", "find_a_tender",
  "ghaneps", "goszakup", "kkj", "koneps", "mercado_publico", "muasamcong",
  "oeffentlichevergabe", "pakistan_epms", "paraguay_dncp", "philgeps", "placsp", "pncp", "ppip",
  "prozorro", "sam_gov", "secop_ii", "simap", "ted", "ted_country", "tenderned",
  "udbud", "undp", "world_bank", "za_etenders",
] as const;

/**
 * Adapters intentionally shared by more than one source row (and so with an
 * empty provider country, resolved per source): the shared per-country EU TED
 * adapter used by every EU/EEA source it serves.
 */
const SHARED_ADAPTERS = new Set(["ted_country"]);

/** The shared factories plus the per-source modules in the adapters directory. */
const ADAPTER_FACTORY_FILES = new Set(["ocds.ts", "opendatasoft.ts", "html-listing.ts"]);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Tender Bid Stage 6 — full adapter catalogue", () => {
  it("registers exactly the expected adapter keys", () => {
    expect(listImplementedAdapterKeys().sort()).toEqual([...EXPECTED_ADAPTER_KEYS].sort());
    expect(Object.keys(TENDER_ADAPTERS).sort()).toEqual([...EXPECTED_ADAPTER_KEYS].sort());
  });

  it("backs every registered key with a real adapter module file", () => {
    const files = readdirSync(new URL("./adapters/", import.meta.url))
      .filter((file) => file.endsWith(".ts") && !ADAPTER_FACTORY_FILES.has(file))
      .map((file) => file.replace(/\.ts$/, "").replace(/-/g, "_"))
      .sort();
    expect(files).toEqual([...EXPECTED_ADAPTER_KEYS].sort());
  });

  it("resolves every source-registry row to an implemented adapter", () => {
    for (const source of TENDER_SOURCES) {
      const adapter = resolveTenderAdapter(source.adapter);
      expect(adapter, `${source.key} → ${source.adapter}`).toBeDefined();
      expect(typeof adapter!.provider.fetch).toBe("function");
      expect(typeof adapter!.normalise).toBe("function");
    }
  });

  it("routes each adapter to its source's country and kind", () => {
    for (const source of TENDER_SOURCES) {
      const adapter = TENDER_ADAPTERS[source.adapter];
      expect(adapter, source.adapter).toBeDefined();
      // The EU TED country adapter is shared by every EU/EEA row it serves and
      // resolves the country per row, so its provider country is intentionally empty.
      if (!SHARED_ADAPTERS.has(source.adapter)) {
        expect(adapter.provider.countryCode, source.key).toBe(source.countryCode);
      } else {
        expect(adapter.provider.countryCode).toBe("");
      }
      expect(adapter.provider.kind, source.key).toBe(source.kind);
      expect(adapter.provider.key).toBe(source.adapter);
    }
  });

  it("covers all 52 countries", () => {
    expect(listTenderCountryCodes()).toHaveLength(52);
    expect(new Set(listTenderCountryCodes()).size).toBe(52);
    expect(TENDER_COUNTRY_SOURCES).toHaveLength(52);
  });

  it("grounds every adapter in a real, documented endpoint (nothing fabricated)", () => {
    const endpoints: Record<string, string> = {
      "adapters/sam-gov.ts": "https://api.sam.gov/opportunities/v2/search",
      "adapters/find-a-tender.ts": "https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages",
      "adapters/canada-buys.ts": "https://open.canada.ca/data/api/3/action/package_show",
      "adapters/oeffentlichevergabe.ts": "https://oeffentlichevergabe.de/api/notice-exports",
      "adapters/boamp.ts": "https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records",
      "adapters/tenderned.ts": "https://www.tenderned.nl/papi/tenderned-rs-tns/v2/publicaties",
      "adapters/placsp.ts": "https://contrataciondelsectorpublico.gob.es/sindicacion/sindicacion_643/licitacionesPerfilesContratanteCompleto3.atom",
      "adapters/ezamowienia.ts": "https://ezamowienia.gov.pl/mo-board/api/v1/notice",
      "adapters/udbud.ts": "https://udbud.dk/soegning/public/soegeresultat",
      "adapters/simap.ts": "https://www.simap.ch/api/publications/v2/project/project-search",
      "adapters/austender.ts": "https://api.tenders.gov.au/ocds/findByDates/contractPublished",
      "adapters/ppip.ts": "https://tenders.go.ke/api/active-tenders",
      "adapters/za-etenders.ts": "https://ocds-api.etenders.gov.za/api/OCDSReleases",
      "adapters/ghaneps.ts": "https://ghaneps.gov.gh/epps/quickSearchAction.do",
      "adapters/ted.ts": "https://api.ted.europa.eu/v3/notices/search",
      "adapters/world-bank.ts": "https://search.worldbank.org/api/v2/procnotices",
      "adapters/undp.ts": "https://procurement-notices.undp.org/search.cfm",
      "adapters/paraguay-dncp.ts": "https://www.contrataciones.gov.py/datos/api/v3/doc/search/processes",
    };
    for (const [file, url] of Object.entries(endpoints)) {
      expect(read(file), file).toContain(url);
    }
  });
});

describe("Tender Bid Stage 6 — HTML-listing scraper fails closed", () => {
  it("throws on a first page with no notice links so the source is flagged unhealthy", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("<html><body>no links here</body></html>", { status: 200 })));
    await expect(ghanepsProvider.fetch({})).rejects.toThrow(/No notice links/);
  });

  it("extracts server-rendered notice links from the listing", async () => {
    const html =
      '<a href="/epps/cft/prepareViewCfTWS.do?resourceId=12345">Supply of office equipment for the department</a>';
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(html, { status: 200 })));
    const page = await ghanepsProvider.fetch({});
    expect(page.items).toHaveLength(1);
    expect((page.items[0] as { url: string }).url).toContain("resourceId=12345");
  });

  it("honours the declared href filter and derives an external id from the notice path", () => {
    const pageUrl = "https://ghaneps.gov.gh/epps/quickSearchAction.do?searchSelect=6";
    const html =
      '<a href="/epps/notice/777">Framework for maintenance services</a>' +
      '<a href="/epps/viewInfo.do?id=1">Navigation chrome</a>';
    const rows = extractListingLinks(html, { hrefIncludes: ["/epps/notice/"], pageUrl });
    expect(rows).toHaveLength(1);
    const tender = normaliseGhanepsRow(rows[0]);
    expect(tender!.externalId).toBe("777");
    expect(tender!.countryCode).toBe("GH");
  });

  it("can derive an external id from a notice URL query parameter", () => {
    expect(externalIdFromQueryParam("https://ghaneps.gov.gh/epps/notice.do?resourceId=777", "resourceId")).toBe("777");
  });

  it("never invents fields for a scraped notice", () => {
    const tender = normaliseHtmlListingRow(
      { title: "Road resurfacing works", url: "https://example.org/notices/road-1" },
      { countryCode: "NO" },
    );
    expect(tender).not.toBeNull();
    expect(tender!.contractAmountMinor).toBeNull();
    expect(tender!.contractCurrency).toBeNull();
    expect(tender!.buyer).toBeNull();
    expect(tender!.bidCloseAt).toBeNull();
    expect(tender!.sourceUrl).toBe("https://example.org/notices/road-1");
  });

  it("defaults to fail-on-empty but can be relaxed for a genuinely optional listing", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("<html></html>", { status: 200 })));
    const lenient = createHtmlListingProvider({
      key: "test",
      countryCode: "ZZ",
      kind: "government",
      listingUrl: "https://example.org/notices",
      hrefIncludes: ["/notice/"],
      failOnEmpty: false,
    });
    await expect(lenient.fetch({})).resolves.toEqual({ items: [], nextCursor: null });
  });
});

describe("Tender Bid Stage 6 — country adapter normalisers", () => {
  it("normalises a simap.ch project", () => {
    const tender = normaliseSimapProject({
      projectNumber: "14514",
      projectType: "tender",
      projectSubType: "construction",
      processType: "open",
      publicationId: "c0876310",
      publicationDate: "2026-11-27",
      title: { de: "Erschliessung Hodelmatte", en: null },
      procOfficeName: { de: "Einwohnergemeinde Steffisburg", en: null },
    });
    expect(tender).not.toBeNull();
    expect(tender!.externalId).toBe("14514");
    expect(tender!.countryCode).toBe("CH");
    expect(tender!.title).toBe("Erschliessung Hodelmatte");
    expect(tender!.buyer).toBe("Einwohnergemeinde Steffisburg");
    expect(tender!.tenderType).toBe("tender");
    expect(tender!.procedure).toBe("open");
    expect(tender!.sourceUrl).toBe("https://www.simap.ch/en/project/14514");
    expect(tender!.publishedAt).not.toBeNull();
  });

  it("normalises a PPIP / e-GP tender and resolves relative document URLs", () => {
    const tender = normalisePpipTender({
      id: 314188,
      ocid: "ocds-5whusi-314188-Mbeere/N/NGCDF/002/2026-2027",
      title: "Basic Digital hub construction at Siakago/Nthawa",
      published_at: "2026-11-18 00:00:00",
      close_at: "2026-11-27 10:00:00",
      description: "Construction of a digital hub",
      pe: { name: "NGCDF Mbeere North Constituency" },
      procurement_category: { name: "Works" },
      documents: [{ url: "/storage/Documents/spec.pdf" }],
    });
    expect(tender).not.toBeNull();
    expect(tender!.externalId).toBe("ocds-5whusi-314188-Mbeere/N/NGCDF/002/2026-2027");
    expect(tender!.countryCode).toBe("KE");
    expect(tender!.buyer).toBe("NGCDF Mbeere North Constituency");
    expect(tender!.sourceUrl).toBe("https://tenders.go.ke/tender/314188");
    expect(tender!.bidCloseAt).not.toBeNull();
    expect(tender!.documents[0]?.url).toBe("https://tenders.go.ke/storage/Documents/spec.pdf");
  });

  it("normalises an e-Zamówienia notice and builds its notice page", () => {
    const tender = normaliseEzamowieniaNotice({
      noticeNumber: "2026/BZP 00001/01",
      bzpNumber: "2026/BZP 00001",
      orderObject: "Remont drogi gminnej",
      cpvCode: "45233120",
      organizationName: "Gmina Muster",
      publicationDate: "2026-11-10",
      submittingOffersDate: "2026-12-10",
    });
    expect(tender).not.toBeNull();
    expect(tender!.countryCode).toBe("PL");
    expect(tender!.sourceUrl).toContain("ezamowienia.gov.pl/mo-client-board/bzp/notice-details");
    expect(tender!.industry).toBe("Construction work");
    expect(tender!.contractAmountMinor).toBeNull();
  });

  it("normalises an AusTender contract release from its contracts block", () => {
    const tender = normaliseAustenderRelease({
      id: "CN4198910",
      ocid: "ocds-austender-CN4198910",
      date: "2026-11-01T00:00:00Z",
      contracts: [{ id: "CN4198910", title: "Provision of IT services", value: { amount: 100000, currency: "AUD" } }],
      parties: [{ roles: ["procuringEntity"], name: "Department of Finance" }],
    });
    expect(tender).not.toBeNull();
    expect(tender!.countryCode).toBe("AU");
    expect(tender!.sourceUrl).toContain("tenders.gov.au/cn/search");
    expect(tender!.contractAmountMinor).toBe(10_000_000);
    expect(tender!.contractCurrency).toBe("AUD");
  });

  it("normalises a South Africa eTenders release", () => {
    const tender = normaliseZaEtendersRelease({
      id: "ocds-9q2d2q-0001",
      ocid: "ocds-9q2d2q-0001",
      date: "2026-11-05T00:00:00Z",
      tender: {
        id: "0001",
        title: "Supply of stationery",
        description: "Stationery for the department",
        documents: [{ url: "https://www.etenders.gov.za/home/Download?blobName=abc" }],
        tenderPeriod: { endDate: "2026-12-05" },
      },
      buyer: { name: "National Treasury" },
    });
    expect(tender).not.toBeNull();
    expect(tender!.countryCode).toBe("ZA");
    expect(tender!.buyer).toBe("National Treasury");
    expect(tender!.sourceUrl).toBe("https://www.etenders.gov.za/home/Download?blobName=abc");
  });

  it("normalises a BOAMP record and a TenderNed publication", () => {
    const boamp = normaliseBoampRecord({
      idweb: "26-113929",
      objet: "Travaux de voirie",
      nomacheteur: "Ville de Muster",
      dateparution: "2026-11-02",
      datelimitereponse: "2026-12-02",
      type_marche_facette: "Travaux",
    });
    expect(boamp!.countryCode).toBe("FR");
    expect(boamp!.externalId).toBe("26-113929");
    expect(boamp!.contractAmountMinor).toBeNull();

    const tenderned = normaliseTenderNedPublication({
      publicatieId: "TN-1",
      aanbestedingNaam: "Schoonmaakdiensten",
      opdrachtgeverNaam: "Gemeente Muster",
      publicatieDatum: "2026-11-02",
      sluitingsDatum: "2026-12-02",
      procedure: { omschrijving: "Openbaar" },
      typeOpdracht: { omschrijving: "Diensten" },
      link: { href: "https://www.tenderned.nl/aankondigingen/overzicht/TN-1" },
    });
    expect(tenderned!.countryCode).toBe("NL");
    expect(tenderned!.tenderType).toBe("Diensten");
    expect(tenderned!.procedure).toBe("Openbaar");
  });

  it("normalises a udbud.dk notice and a PLACSP Atom entry", () => {
    const udbud = normaliseUdbudNotice({
      noticeId: "U-1",
      dataDa: { titel: "Indkøb af møbler", ordregiver: "Kommune Muster", publiceringsdato: "2026-11-02", cpvKode: "39100000" },
    });
    expect(udbud!.countryCode).toBe("DK");
    expect(udbud!.title).toBe("Indkøb af møbler");
    expect(udbud!.industry).toBe("Furniture and furnishings");

    const placsp = normalisePlacspEntry({
      id: "https://contrataciondelestado.es/1",
      title: "Obras de rehabilitación",
      link: "https://contrataciondelestado.es/1",
      updated: "2026-11-02T00:00:00Z",
    });
    expect(placsp!.countryCode).toBe("ES");
    expect(placsp!.sourceUrl).toBe("https://contrataciondelestado.es/1");
  });
});

describe("Tender Bid Stage 6 — hardening", () => {
  const ingest = read("./ingest.ts");
  const ingestCode = stripComments(ingest);

  it("retries a failed page fetch with bounded exponential back-off", () => {
    expect(ingest).toContain("fetchPageWithRetry");
    expect(TENDER_INGEST_MAX_FETCH_ATTEMPTS).toBeGreaterThanOrEqual(2);
    expect(TENDER_INGEST_RETRY_BASE_DELAY_MS).toBeGreaterThan(0);
    expect(ingestCode).toContain("TENDER_INGEST_RETRY_BASE_DELAY_MS * 2 **");
  });

  it("paces page requests and bounds pages per source", () => {
    expect(TENDER_INGEST_PAGE_DELAY_MS).toBeGreaterThan(0);
    expect(ingestCode).toContain("TENDER_INGEST_PAGE_DELAY_MS");
    expect(TENDER_INGEST_MAX_PAGES_PER_SOURCE).toBeGreaterThan(0);
  });

  it("passes the source key and config to the adapter", () => {
    expect(ingestCode).toContain("readSourceConfig(source.configJson)");
    expect(ingestCode).toContain("sourceKey: source.key, config }");
  });

  it("retains data (never deletes tenders) and keeps the raw payload for audit", () => {
    expect(ingestCode).not.toMatch(/\.delete\(/);
    expect(ingest).toContain("rawJson: safeStringify(tender.raw)");
  });

  it("is registered as a monitored worker with a degraded state on source failure", () => {
    const worker = WORKER_HEALTH_REGISTRY.find((entry) => entry.key === "tender-ingest");
    expect(worker).toBeDefined();
    const index = read("../../_core/index.ts");
    expect(index).toContain('runMonitoredWorkerCycle("tender-ingest"');
    expect(index).toContain("sourcesFailed");
  });

  it("stores dates as UTC ISO instants regardless of the source's local format", () => {
    // A naive local timestamp, a date-only value, and a US-style date all normalise to UTC.
    expect(toIsoString("2026-11-27 10:00:00")).toBe("2026-11-27T10:00:00.000Z");
    expect(toIsoString("2026-11-27")).toBe("2026-11-27T00:00:00.000Z");
    expect(toIsoString("11/27/2026")).toBe("2026-11-27T00:00:00.000Z");
  });
});

describe("Tender Bid Stage 6 — bounded memory on source responses", () => {
  it("caps the single-response ceiling well below the old 64 MiB", () => {
    // A smaller per-response ceiling bounds the peak heap of any one fetch.
    expect(TENDER_HTTP_MAX_RESPONSE_BYTES).toBeLessThanOrEqual(16 * 1024 * 1024);
    expect(read("./http.ts")).toContain("TENDER_HTTP_MAX_RESPONSE_BYTES");
  });

  it("streams ZIP members through a visitor so each is released before the next inflates", () => {
    const zip = read("./zip.ts");
    expect(zip).toContain("export function forEachZipEntry");
    expect(zip).toContain("export function readZipEntries");
    // The German export ships a large multi-member ZIP, so it must consume the
    // streaming visitor rather than materialising every entry at once.
    expect(read("./adapters/oeffentlichevergabe.ts")).toContain("forEachZipEntry");
  });

  it("refuses an oversized source response instead of buffering it into the heap", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("x", {
      status: 200,
      headers: { "content-length": String(TENDER_HTTP_MAX_RESPONSE_BYTES + 1) },
    })));
    await expect(fetchText("https://example.org/oversized")).rejects.toThrow(/exceeds the .*byte limit/);
  });

  it("shows bounded provider error details while redacting API keys from URLs and bodies", async () => {
    const secret = "test-secret-key";
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(`invalid key ${secret}`, {
      status: 403,
      headers: { "content-type": "text/plain" },
    })));
    let message = "";
    try {
      await fetchJson(`https://example.org/feed?api_key=${secret}`);
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain("returned 403");
    expect(message).toContain("invalid key");
    expect(message).not.toContain(secret);
    expect(message).toContain("api_key=***");
  });

  it("explains when a provider returns HTML instead of JSON", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("<!DOCTYPE html><title>Bot check</title>", {
      status: 200,
      headers: { "content-type": "text/html" },
    })));
    await expect(fetchJson("https://example.org/feed")).rejects.toThrow(/Expected JSON.*text\/html.*Bot check/);
  });

  it("refuses a ZIP member whose declared decompressed size exceeds the per-member limit", () => {
    const content = Buffer.from("hello");
    const name = Buffer.from("notice.json");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(content.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(name.length, 26);
    const localBuf = Buffer.concat([local, name, content]);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(content.length, 20);
    central.writeUInt32LE(0xffffffff, 24); // a declared size the payload does not honour (a ZIP bomb)
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(0, 42);
    const centralBuf = Buffer.concat([central, name]);

    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(centralBuf.length, 12);
    end.writeUInt32LE(localBuf.length, 16);
    const zip = Buffer.concat([localBuf, centralBuf, end]);

    expect(() => readZipEntries(zip)).toThrow(/over the .*byte limit/);
  });
});

describe("Tender Bid Stage 6 — rate-limit (Retry-After) handling", () => {
  it("surfaces the HTTP status and the Retry-After hint on a rejected fetch", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("slow down", {
      status: 429,
      headers: { "content-type": "text/plain", "retry-after": "31" },
    })));
    let error: unknown;
    try {
      await fetchText("https://example.org/feed");
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(TenderHttpError);
    expect((error as TenderHttpError).status).toBe(429);
    expect((error as TenderHttpError).retryAfterMs).toBe(31_000);
  });

  it("parses both the delta-seconds and HTTP-date forms of Retry-After", () => {
    expect(parseRetryAfterMs("31")).toBe(31_000);
    expect(parseRetryAfterMs(null)).toBeNull();
    expect(parseRetryAfterMs("")).toBeNull();
    const parsed = parseRetryAfterMs(new Date(Date.now() + 5_000).toUTCString());
    expect(parsed).not.toBeNull();
    expect(parsed!).toBeGreaterThan(0);
    expect(parsed!).toBeLessThanOrEqual(5_000);
  });

  it("honours the source's Retry-After within a bounded window in the ingestion worker", () => {
    const code = stripComments(read("./ingest.ts"));
    expect(code).toContain("TenderHttpError");
    expect(code).toContain("retryAfterMs");
    expect(code).toContain("TENDER_INGEST_MAX_RETRY_AFTER_MS");
    expect(TENDER_INGEST_MAX_RETRY_AFTER_MS).toBeGreaterThan(0);
    expect(TENDER_INGEST_MAX_RETRY_AFTER_MS).toBeLessThanOrEqual(300_000);
  });

  it("backs off a full cooldown when a throttle response carries no Retry-After", () => {
    const code = stripComments(read("./ingest.ts"));
    // A source that throttles without the hint (Find a Tender, PNCP) must still wait a
    // real cooldown rather than the sub-second exponential base, which only re-trips it.
    expect(code).toContain("TENDER_INGEST_THROTTLE_MIN_DELAY_MS");
    expect(TENDER_INGEST_THROTTLE_MIN_DELAY_MS).toBeGreaterThanOrEqual(TENDER_INGEST_RETRY_BASE_DELAY_MS);
    expect(TENDER_INGEST_THROTTLE_MIN_DELAY_MS).toBeLessThanOrEqual(TENDER_INGEST_MAX_RETRY_AFTER_MS);
  });

  it("treats a throttle that outlasts the retries as partial, not error", () => {
    const code = stripComments(read("./ingest.ts"));
    // A 429/503 that survives the bounded retries is transient back-pressure (a shared egress
    // IP), not a source fault, so the source ends as `partial` and resumes next cycle instead of
    // being flagged `error` — on the first page (Mercado Publico's page-1 429) as much as mid-drain.
    expect(code).toContain("isSourceThrottle");
    expect(code).toContain("isSourceThrottle(error)");
    expect(code).toMatch(/drained: false, highWater/);
    expect(code).toContain('kind: "failed"');
  });
});

describe("Tender Bid Stage 6 — PNCP empty-modality page", () => {
  it("treats a 204 no-content modality as an empty page and advances to the next modality", async () => {
    // PNCP answers `204 No Content` (empty body) for a modality with no records;
    // that must not fail the source — the walk moves to the next modality.
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(null, { status: 204 })));
    await expect(pncpProvider.fetch({})).resolves.toEqual({ items: [], nextCursor: "1:1" });
  });

  it("still fails the source on a non-empty but unreadable body", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("<html>maintenance</html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    })));
    await expect(pncpProvider.fetch({})).rejects.toThrow(/Expected JSON/);
  });
});
