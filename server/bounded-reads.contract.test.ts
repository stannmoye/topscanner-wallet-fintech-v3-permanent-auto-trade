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
    // The desk must stay bounded (2000 rows) and newest-first regardless of
    // whether it is built with drizzle or an adaptive raw query.
    expect(/LIMIT\s+2000/i.test(body) || body.includes(".limit(2000)")).toBe(true);
    expect(/ORDER BY\s+.*updatedAt\s+DESC/i.test(body) || body.includes("desc(supportTickets.updatedAt)")).toBe(true);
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

describe("keyset trade pagination (stage 8)", () => {
  const gatewaySource = readFileSync(new URL("./customer-api/gateway.ts", import.meta.url), "utf8");

  it("walks a customer's trade history in bounded id-cursor windows", () => {
    const { start, end, body } = bodyAfter("export async function listTradesPage(");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    expect(body).toContain("lt(tradePositions.id,beforeId)");
    expect(body).toContain("orderBy(desc(tradePositions.id))");
    expect(body).toContain(".limit(limit+1)");
    expect(body).toContain("slice(0,limit)");
    expect(body).toContain("hasMore");
    expect(body).toContain("nextCursor");
    // The page helper is a read: it must never mutate a trade or ledger row.
    expect(body).not.toContain(".update(");
    expect(body).not.toContain(".insert(");
    expect(body).not.toContain(".delete(");
  });

  it("keeps the unpaged REST /trades response unchanged and adds opt-in paging", () => {
    const start = gatewaySource.indexOf('router.get("/trades"');
    const end = gatewaySource.indexOf('router.get("/opportunities"', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const handler = gatewaySource.slice(start, end);
    // No paging params -> the historical response is preserved exactly.
    expect(handler).toContain("{ items, nextCursor: null }");
    expect(handler).toContain("const hasPaging =");
    expect(handler).toContain("if (!hasPaging)");
    // With paging params -> one bounded keyset page with a real cursor.
    expect(handler).toContain("listTradesPage(auth.userId, { beforeId, limit })");
    expect(handler).toContain("nextCursor: page.nextCursor");
    expect(handler).toContain("hasMore: page.hasMore");
  });
});
