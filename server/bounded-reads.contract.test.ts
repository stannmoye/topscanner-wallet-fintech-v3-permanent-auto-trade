import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./db.ts", import.meta.url), "utf8");

// Slice one exported function body: from its declaration up to the next
// `export async function` (uniform for the single-line and multi-line helpers).
function bodyAfter(marker: string) {
  const start = source.indexOf(marker);
  const end = source.indexOf("\nexport async function ", start + marker.length);
  return { start, end, body: source.slice(start, end) };
}

describe("bounded list reads (stage 7 memory safety)", () => {
  it("caps the admin-only support ticket desk and keeps newest-first ordering", () => {
    const { start, end, body } = bodyAfter("export async function listAllTickets()");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expect(body).toContain(".limit(2000)");
    expect(body).toContain("desc(supportTickets.updatedAt)");
  });

  it("caps the admin open-offer list", () => {
    const { start, end, body } = bodyAfter("export async function listOpenOffers()");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expect(body).toContain(".limit(2000)");
    expect(body).toContain("orderBy(opportunityOffers.closesAt)");
  });

  it("caps the admin pending-settlement queue", () => {
    const { start, end, body } = bodyAfter("export async function listPendingSettlements()");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expect(body).toContain(".limit(1000)");
    expect(body).toContain("orderBy(desc(tradePositions.confirmedAt))");
  });

  it("caps the customer trade history read without dropping the newest trades", () => {
    const { start, end, body } = bodyAfter("export async function listTrades(userId:number)");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expect(body).toContain(".limit(5000)");
    expect(body).toContain("orderBy(desc(tradePositions.confirmedAt))");
  });

  it("bounds the admin customer directory and scopes every auxiliary read to the same window", () => {
    const { start, end, body } = bodyAfter("export async function listAdminCustomers()");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const rows = body.slice(body.indexOf("const rows="), body.indexOf("const controls="));
    expect(rows).toContain(".limit(5000)");
    expect(body).toContain("const visibleUserIds=rows.map(row=>Number(row.id))");
    expect(body).toContain("inArray(customerControls.userId,visibleUserIds)");
    expect(body).toContain("inArray(customerPackageSubscriptions.userId,visibleUserIds)");
    expect(body).toContain("inArray(balanceLedger.userId,visibleUserIds)");
    // Each auxiliary read is skipped rather than issued with an empty id window.
    expect(body).toContain("visibleUserIds.length?await");
  });
});
