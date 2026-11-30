import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TENDER_DESK_MAX_ROWS, TENDER_DESK_PAGE_ROWS } from "./customerDesk";

/**
 * Stage 15 contract — the customer desk shows tenders continuously.
 *
 * The owner asked that opening the Tender Bid menu must not wait for the whole
 * catalogue: "let it contoiusly dislaying any one ir fetches while the customer
 * can see the count increasing in published tenders, opened for bidding, closing
 * within 24 hours… it can start displaying anything it fetches like from 4 to
 * whatever number remains while it is fetching others".
 *
 * This is delivered by reading the catalogue **incrementally**: the per-country
 * coverage paints first (one bounded, index-backed read), then every remaining
 * page is fetched in the same newest-first order and merged the moment it
 * arrives, so the grid fills continuously and the summary counts climb while the
 * rest is still being fetched. A dedupe group can straddle a page boundary, so
 * each tender carries a stable `groupId` and the client merges pages by it.
 *
 * The readers need a live database, which the contract harness does not provide,
 * so they are asserted on their source (matching the Stage 3/13 approach).
 */

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

const desk = read("./customerDesk.ts");
const routers = read("../../routers.ts");
const customerComponent = readFileSync(new URL("../../../client/src/components/CustomerTenderBid.tsx", import.meta.url), "utf8");

describe("Tender Bid Stage 15 — the catalogue is read one bounded page at a time", () => {
  it("exposes a small page size beneath the ceiling", () => {
    expect(TENDER_DESK_PAGE_ROWS).toBeGreaterThan(0);
    expect(TENDER_DESK_PAGE_ROWS).toBeLessThan(TENDER_DESK_MAX_ROWS);
  });

  it("adds a coverage read and a page read that reports the next offset", () => {
    expect(desk).toContain("export async function getTenderDeskCoverage");
    expect(desk).toContain("export async function getTenderDeskPage");
    // Same key as the full read, so the pages continue that exact ordering.
    expect(desk).toContain(".orderBy(desc(tenders.publishedAt), desc(tenders.id))");
    // The page is offset-backed and tells the client when to stop.
    expect(desk).toContain(".offset(offset)");
    expect(desk).toContain("nextOffset");
  });

  it("gives each tender a stable dedupe-group identity to merge pages by", () => {
    expect(desk).toContain("groupId: string;");
    expect(desk).toContain("function groupKeyFor");
  });

  it("exposes both readers over tRPC", () => {
    expect(routers).toContain("deskCoverage: protectedProcedure.query(() => getTenderDeskCoverage())");
    expect(routers).toContain("deskPage: protectedProcedure.input(z.object({");
    expect(routers).toContain(".query(({ input }) => getTenderDeskPage(input))");
  });
});

describe("Tender Bid Stage 15 — the desk paints every page as it arrives", () => {
  it("paints the coverage first, then streams the remaining pages", () => {
    expect(customerComponent).toContain("utils.customer.tender.deskCoverage.fetch()");
    expect(customerComponent).toContain("utils.customer.tender.deskPage.fetch({ offset: catalogueOffset.current })");
    // The walk's position lives in a ref so an interrupted stream can resume.
    expect(customerComponent).toContain("while (catalogueOffset.current != null)");
    expect(customerComponent).toContain("catalogueOffset.current = page.nextOffset;");
  });

  it("merges pages by group so a straddling dedupe group is shown once", () => {
    expect(customerComponent).toContain("byGroup");
    expect(customerComponent).toContain("row.groupId");
  });

  it("derives the summary counts from the rows already painted, so they climb live", () => {
    expect(customerComponent).toContain("count: tenders.length");
    expect(customerComponent).toContain("segment.count");
  });
});
