import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TENDER_DESK_HEAD_ROWS, TENDER_DESK_MAX_ROWS } from "./customerDesk";
import { TENDER_ADMIN_HEAD_ROWS, TENDER_ADMIN_MAX_ROWS } from "./admin";

/**
 * Stage 13 contract — instant catalogues and the 76,000-tender cap.
 *
 * The owner asked that the desk show tenders the moment the menu opens, instead
 * of waiting for the whole catalogue: "while fetching the 18k records if it
 * fetches 50 first display the 50 while it's still fetching others". This is
 * delivered with an **instant head** read on both desks — a single index-backed
 * `ORDER BY <time> DESC, id DESC LIMIT n` that returns in milliseconds and whose
 * rows are a strict prefix of the full read's ordering, so the full catalogue
 * replaces them seamlessly when it arrives. The owner also raised the cap from
 * 18,000 to 76,000 and asked for the read paths to stay fast at that size, which
 * the new covering indexes deliver.
 *
 * The readers need a live database, which the contract harness does not provide,
 * so they are asserted on their source (matching the Stage 3/7 approach).
 */

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

const desk = read("./customerDesk.ts");
const admin = read("./admin.ts");
const routers = read("../../routers.ts");
const schema = readFileSync(new URL("../../../drizzle/schema.ts", import.meta.url), "utf8");
const customerComponent = readFileSync(new URL("../../../client/src/components/CustomerTenderBid.tsx", import.meta.url), "utf8");
const adminComponent = readFileSync(new URL("../../../client/src/components/AdminTenderBid.tsx", import.meta.url), "utf8");
const migration = read("../../../drizzle/0135_tender_desk_performance.sql");
const journal = JSON.parse(readFileSync(new URL("../../../drizzle/meta/_journal.json", import.meta.url), "utf8"));

describe("Tender Bid Stage 13 — the desk cap is raised to 76,000", () => {
  it("raises the read ceiling well past 18,000 with a small instant head beneath it", () => {
    expect(TENDER_DESK_MAX_ROWS).toBe(76000);
    expect(TENDER_DESK_MAX_ROWS).toBeGreaterThan(18000);
    expect(TENDER_DESK_HEAD_ROWS).toBeGreaterThan(0);
    expect(TENDER_DESK_HEAD_ROWS).toBeLessThanOrEqual(TENDER_DESK_MAX_ROWS);
  });
});

describe("Tender Bid Stage 13 — the customer desk shows an instant head", () => {
  it("adds an index-backed, bounded head read that prefixes the full ordering", () => {
    expect(desk).toContain("export async function getTenderDeskHead");
    // Same key the full read uses, so the head is a strict prefix of it.
    expect(desk).toContain(".orderBy(desc(tenders.publishedAt), desc(tenders.id))");
    expect(desk).toContain(".limit(Math.max(1, Math.min(TENDER_DESK_MAX_ROWS, Math.floor(limit))))");
  });

  it("exposes the head over tRPC", () => {
    expect(routers).toContain("getTenderDeskHead");
    expect(routers).toContain("overviewHead: protectedProcedure.query(() => getTenderDeskHead())");
  });

  it("paints the head rows while the full catalogue is still loading", () => {
    expect(customerComponent).toContain("utils.customer.tender.deskCoverage.fetch()");
    expect(customerComponent).toContain("utils.customer.tender.deskPage.fetch({ offset: catalogueOffset.current })");
    expect(customerComponent).toContain("tb-loading-more");
  });
});

describe("Tender Bid Stage 13 — the administrator desk shows an instant head", () => {
  it("adds a bounded head read beneath the filtered-list ceiling", () => {
    expect(admin).toContain("export async function listTendersForAdminHead");
    expect(admin).toContain(".orderBy(desc(tenders.lastSyncedAt), desc(tenders.id))");
    expect(TENDER_ADMIN_HEAD_ROWS).toBeGreaterThan(0);
    expect(TENDER_ADMIN_HEAD_ROWS).toBeLessThanOrEqual(TENDER_ADMIN_MAX_ROWS);
  });

  it("exposes the head over tRPC and uses it only when no filter is set", () => {
    expect(routers).toContain("listTendersForAdminHead");
    expect(routers).toContain("listHead: adminProcedure.query(() => listTendersForAdminHead())");
    expect(adminComponent).toContain("tenderCorrections.listHead.useQuery()");
    expect(adminComponent).toContain("noFilters");
  });
});

describe("Tender Bid Stage 13 — the read paths stay index-backed", () => {
  it("adds covering indexes for every desk read path", () => {
    expect(schema).toContain('index("tenders_published_id_idx").on(table.publishedAt, table.id)');
    expect(schema).toContain('index("tenders_country_published_id_idx").on(table.countryCode, table.publishedAt, table.id)');
    expect(schema).toContain('index("tenders_last_synced_id_idx").on(table.lastSyncedAt, table.id)');
  });

  it("ships them in a forward-only migration and journal entry", () => {
    expect(migration).toContain("CREATE INDEX IF NOT EXISTS `tenders_published_id_idx`");
    expect(migration).toContain("CREATE INDEX IF NOT EXISTS `tenders_country_published_id_idx`");
    expect(migration).toContain("CREATE INDEX IF NOT EXISTS `tenders_last_synced_id_idx`");
    const tags = (journal.entries as Array<{ tag: string }>).map((entry) => entry.tag);
    expect(tags).toContain("0135_tender_desk_performance");
  });
});
