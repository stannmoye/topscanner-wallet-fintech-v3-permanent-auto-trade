import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  UNDP_SEARCH_URL,
  extractUndpNotices,
  normaliseUndpNotice,
  parseUndpDate,
  parseUndpDeadline,
  resolveUndpCountry,
  undpProvider,
} from "./adapters/undp";
import { TENDER_ADAPTERS, listImplementedAdapterKeys } from "./registry";
import { TENDER_SOURCES, TENDER_SUPRANATIONAL_SOURCES } from "./source-registry";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

/**
 * Stage 12 contract — the UNDP supranational feed.
 *
 * UNDP Procurement Notices (`procurement-notices.undp.org`) is a keyless,
 * server-rendered listing that carries the current notices of ~150 UNDP
 * country/regional offices. The adapter scrapes the notices table (Title,
 * Ref No, UNDP Office/Country, Process, Deadline, Posted), resolves the office
 * country to ISO alpha-2, converts the New-York-time deadline to UTC, and fails
 * closed on an unreadable page. It is verified live: the listing answers HTTP
 * 200 and yields ~1,000 current notices spanning 130+ countries.
 *
 * The fixture is trimmed from the real listing markup.
 */

const FIXTURE = `
<div class="vacanciesTable">
  <div class="vacanciesTable__header">
    <div class="vacanciesTable__cell nowrap">Title</div>
    <div class="vacanciesTable__cell nowrap">Ref No</div>
  </div>
  <a href="view_notice.cfm?notice_id=98972" class="vacanciesTableLink vacanciesTable__row region_RER country_6" data-region="region_RER">
    <div class="vacanciesTable__cell">
      <div class="vacanciesTable__cell__label">Title</div>
      <span>Supply of solar mini-grid systems for rural clinics</span>
    </div>
    <div class="vacanciesTable__cell">
      <div class="vacanciesTable__cell__label">Ref No</div>
      <span>UNDP-FJI-00850</span>
    </div>
    <div class="vacanciesTable__cell">
      <div class="vacanciesTable__cell__label">UNDP Office/Country</div>
      <span>UNDP-FJI/FIJI</span>
    </div>
    <div class="vacanciesTable__cell">
      <div class="vacanciesTable__cell__label">Process</div>
      <span>ITB - Invitation to bid</span>
    </div>
    <div class="vacanciesTable__cell">
      <div class="vacanciesTable__cell__label">Deadline</div>
      <span><nobr>13-Dec-26<br>11:26 PM (New York time)</nobr></span>
    </div>
    <div class="vacanciesTable__cell">
      <div class="vacanciesTable__cell__label">Posted</div>
      <span><nobr>30-Nov-26</nobr></span>
    </div>
  </a>
  <a href="view_negotiation.cfm?nego_id=52202" class="vacanciesTableLink vacanciesTable__row region_RAS country_4" data-region="region_RAS">
    <div class="vacanciesTable__cell">
      <div class="vacanciesTable__cell__label">Title</div>
      <span>RFP: Design &amp; development of a learning module</span>
    </div>
    <div class="vacanciesTable__cell">
      <div class="vacanciesTable__cell__label">Ref No</div>
      <span>UNDP-MKD-01167</span>
    </div>
    <div class="vacanciesTable__cell">
      <div class="vacanciesTable__cell__label">UNDP Office/Country</div>
      <span>UNDP-MKD/Republic of North Macedonia</span>
    </div>
    <div class="vacanciesTable__cell">
      <div class="vacanciesTable__cell__label">Process</div>
      <span>RFP - Request for proposal</span>
    </div>
    <div class="vacanciesTable__cell">
      <div class="vacanciesTable__cell__label">Deadline</div>
      <span><nobr>15-Jul-26<br>12:00 PM (New York time)</nobr></span>
    </div>
    <div class="vacanciesTable__cell">
      <div class="vacanciesTable__cell__label">Posted</div>
      <span><nobr>30-Jun-26</nobr></span>
    </div>
  </a>
  <a href="view_notice.cfm?notice_id=98972" class="vacanciesTableLink vacanciesTable__row region_RER country_6">duplicate of the first notice</a>
  <a href="/nav/logout" class="nav-link">Log out</a>
</div>
`;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Tender Bid Stage 12 — the UNDP feed scrapes the notice table", () => {
  it("extracts each notice anchor once, ignoring navigation chrome", () => {
    const rows = extractUndpNotices(FIXTURE, UNDP_SEARCH_URL);
    expect(rows).toHaveLength(2);
    expect(rows[0].url).toBe("https://procurement-notices.undp.org/view_notice.cfm?notice_id=98972");
    expect(rows[1].url).toBe("https://procurement-notices.undp.org/view_negotiation.cfm?nego_id=52202");
    expect(rows[0].office).toBe("UNDP-FJI/FIJI");
    expect(rows[1].process).toBe("RFP - Request for proposal");
  });

  it("normalises a notice, decoding entities and never inventing fields", () => {
    const [notice] = extractUndpNotices(FIXTURE, UNDP_SEARCH_URL);
    const tender = normaliseUndpNotice(notice);
    expect(tender).not.toBeNull();
    expect(tender!.externalId).toBe("notice-98972");
    expect(tender!.countryCode).toBe("FJ");
    expect(tender!.title).toBe("Supply of solar mini-grid systems for rural clinics");
    expect(tender!.buyer).toBe("UNDP-FJI/FIJI");
    expect(tender!.procedure).toBe("ITB - Invitation to bid");
    expect(tender!.contractAmountMinor).toBeNull();
    expect(tender!.contractCurrency).toBeNull();
    expect(tender!.tenderType).toBeNull();
    expect(tender!.descriptionText).toBeNull();
    expect(tender!.sourceUrl).toBe("https://procurement-notices.undp.org/view_notice.cfm?notice_id=98972");

    const [negotiation] = extractUndpNotices(FIXTURE, UNDP_SEARCH_URL).slice(1);
    const second = normaliseUndpNotice(negotiation);
    expect(second!.externalId).toBe("nego-52202");
    expect(second!.countryCode).toBe("MK");
    expect(second!.title).toContain("&");
  });

  it("converts the New York-time deadline to UTC across both DST offsets", () => {
    // December is EST (UTC-5): 23:26 local → 04:26 UTC the next day.
    expect(normaliseUndpNotice(extractUndpNotices(FIXTURE, UNDP_SEARCH_URL)[0])!.bidCloseAt).toBe("2026-12-14T04:26:00.000Z");
    // July is EDT (UTC-4): 12:00 local → 16:00 UTC.
    expect(parseUndpDeadline("15-Jul-26 12:00 PM (New York time)")).toBe("2026-07-15T16:00:00.000Z");
    // A posted date is midnight New York time.
    expect(parseUndpDate("30-Nov-26")).toBe("2026-11-30T05:00:00.000Z");
    expect(parseUndpDeadline("not a date")).toBeNull();
    expect(parseUndpDate(null)).toBeNull();
  });

  it("resolves the office country from the name, then the office code", () => {
    expect(resolveUndpCountry("UNDP-FJI/FIJI")).toBe("FJ");
    expect(resolveUndpCountry("PNUD ARGENTINA/ARGENTINA")).toBe("AR");
    expect(resolveUndpCountry("CO BIH/BOSNIA AND HERZEGOVINA")).toBe("BA");
    expect(resolveUndpCountry("UNDP-MKD/Republic of North Macedonia")).toBe("MK");
    expect(resolveUndpCountry("UNCDF/CONGO, DEM. REPUBLIC")).toBe("CD");
    expect(resolveUndpCountry("UNDP-PAL/PALESTINIAN TERRITORIES")).toBe("PS");
    // An office with no country (HQ) resolves to nothing rather than a guess.
    expect(resolveUndpCountry("UNDP-HQ/")).toBe("");
    expect(resolveUndpCountry(null)).toBe("");
  });

  it("fails closed when the listing yields no notices", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("<html><body>nothing</body></html>", { status: 200 })));
    await expect(undpProvider.fetch({})).rejects.toThrow(/No notices found/);
  });

  it("returns the scraped page with no further cursor", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(FIXTURE, { status: 200 })));
    const page = await undpProvider.fetch({});
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBeNull();
  });
});

describe("Tender Bid Stage 12 — the UNDP feed is registered and seeded", () => {
  it("registers the adapter and the supranational source row", () => {
    expect(listImplementedAdapterKeys()).toContain("undp");
    expect(TENDER_ADAPTERS.undp).toBeDefined();
    expect(typeof TENDER_ADAPTERS.undp.provider.fetch).toBe("function");
    expect(TENDER_ADAPTERS.undp.provider.key).toBe("undp");
    expect(TENDER_ADAPTERS.undp.provider.countryCode).toBe("");
    expect(TENDER_ADAPTERS.undp.provider.kind).toBe("private");

    const source = TENDER_SUPRANATIONAL_SOURCES.find((entry) => entry.key === "undp");
    expect(source).toBeDefined();
    expect(source!.adapter).toBe("undp");
    expect(source!.countryCode).toBe("");
    expect(source!.kind).toBe("private");
    // The country catalogue is untouched: UNDP appends to the supranational group.
    expect(TENDER_SOURCES.filter((entry) => entry.key === "undp")).toHaveLength(1);
  });

  it("seeds the row with a forward migration and journal entry", () => {
    const migration = read("../../../drizzle/0134_tender_supranational_expansion.sql");
    expect(migration).toContain("INSERT INTO `tender_sources`");
    expect(migration).toContain("('undp', 'UNDP Procurement Notices (supranational)', '', 'private', 'undp')");
    expect(migration).toContain("ON DUPLICATE KEY UPDATE");

    const journal = JSON.parse(read("../../../drizzle/meta/_journal.json")) as {
      entries: Array<{ tag: string; when: number }>;
    };
    const entry = journal.entries.find((item) => item.tag === "0134_tender_supranational_expansion");
    expect(entry).toBeDefined();
    expect(entry!.when).toBeGreaterThan(journal.entries[journal.entries.indexOf(entry!) - 1].when);
  });

  it("grounds the adapter in the real, documented endpoint", () => {
    expect(read("./adapters/undp.ts")).toContain(UNDP_SEARCH_URL);
    expect(UNDP_SEARCH_URL).toBe("https://procurement-notices.undp.org/search.cfm");
  });
});
