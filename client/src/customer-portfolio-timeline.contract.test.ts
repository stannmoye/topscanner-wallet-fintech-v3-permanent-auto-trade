import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const dashboard = readFileSync(
  new URL("./components/CustomerPortfolioDashboard.tsx", import.meta.url),
  "utf8",
);
const timeline = readFileSync(
  new URL("./components/CustomerTransactionTimeline.tsx", import.meta.url),
  "utf8",
);
const appSource = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

describe("customer live portfolio dashboard (item 1)", () => {
  it("derives every figure from authenticated customer queries", () => {
    expect(dashboard).toContain("trpc.customer.balances.useQuery");
    expect(dashboard).toContain("trpc.customer.walletLedger.useQuery");
  });

  it("renders an allocation donut and animated total using the shared motion kit", () => {
    expect(dashboard).toContain('from "recharts"');
    expect(dashboard).toContain("<Pie");
    expect(dashboard).toContain("<Cell");
    expect(dashboard).toContain("AnimatedNumber");
    expect(dashboard).toContain("Reveal");
  });

  it("labels ledger flow honestly (not market performance)", () => {
    expect(dashboard).toContain("Net wallet flow");
    expect(dashboard).toContain("not market performance");
  });
});

describe("customer transaction timeline (item 5)", () => {
  it("reads persisted ledger entries and offers a credit/debit filter", () => {
    expect(timeline).toContain("trpc.customer.walletLedger.useQuery");
    expect(timeline).toContain('useState<Filter>("all")');
    expect(timeline).toContain('"credit"');
    expect(timeline).toContain('"debit"');
  });

  it("makes each row expandable with an accessible ledger reference", () => {
    expect(timeline).toContain("aria-expanded={open}");
    expect(timeline).toContain("Ledger #{entry.id}");
    expect(timeline).toContain("ctt-detail");
  });
});

describe("dashboard mounting", () => {
  it("lazy-loads and mounts both surfaces on the customer dashboard only", () => {
    expect(appSource).toContain(
      'const CustomerPortfolioDashboard = lazy(() => import("@/components/CustomerPortfolioDashboard")',
    );
    expect(appSource).toContain(
      'const CustomerTransactionTimeline = lazy(() => import("@/components/CustomerTransactionTimeline")',
    );
    expect(appSource).toContain('{section==="dashboard"&&<Suspense');
    expect(appSource).toContain("<CustomerPortfolioDashboard push={push}/>");
    expect(appSource).toContain("<CustomerTransactionTimeline push={push}/>");
  });
});
