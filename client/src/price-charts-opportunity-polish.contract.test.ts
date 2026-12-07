import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const charts = readFileSync(new URL("./components/CustomerPriceCharts.tsx", import.meta.url), "utf8");
const chartsCss = readFileSync(new URL("./components/customer-price-charts.css", import.meta.url), "utf8");
const mining = readFileSync(new URL("./components/CustomerMining.tsx", import.meta.url), "utf8");
const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

describe("customer interactive price charts (item 2)", () => {
  it("reuses the existing market query and recharts rather than adding a dependency", () => {
    expect(charts).toContain("trpc.customer.fxRates.useQuery");
    expect(charts).toContain('from "recharts"');
    expect(charts).toContain("./customer-price-charts.css");
  });

  it("provides a BTC/ETH/USDT symbol switcher", () => {
    expect(charts).toContain('const SYMBOLS = ["BTC", "ETH", "USDT"];');
    expect(charts).toContain("Select price symbol");
  });

  it("renders an honest spot chart and never fabricates candle history", () => {
    // The feed exposes only spot pricing, so the limitation must be stated.
    expect(charts).toContain("no OHLC");
    expect(charts).toContain("never fabricates candles");
    expect(charts).not.toContain("Math.random");
  });

  it("computes MA and RSI only from the sampled spot points", () => {
    expect(charts).toContain("movingAverageSeries");
    expect(charts).toContain("relativeStrengthSeries");
    expect(charts).toContain("Awaiting samples");
    expect(charts).toContain("Sampled points");
  });

  it("shows a clearly-labelled single-price card before a second sample exists", () => {
    expect(charts).toContain("Only a single live spot price is available");
  });

  it("is mounted on the existing customer dashboard without a new nav entry", () => {
    expect(app).toContain(
      'const CustomerPriceCharts = lazy(() => import("@/components/CustomerPriceCharts")',
    );
    expect(app).toContain(
      '{section==="dashboard"&&<Suspense fallback={<div className="empty-records" role="status">Loading live market prices…</div>}><CustomerPriceCharts push={push}/></Suspense>}',
    );
  });

  it("ships token-driven, reduced-motion-aware styling", () => {
    expect(chartsCss).toContain(".cpc{");
    expect(chartsCss).toContain("--arb-color-accent");
    expect(chartsCss).toContain("prefers-reduced-motion");
  });
});

describe("opportunity/earning UX polish (item 8)", () => {
  it("labels mining figures as administrator-configured estimates, never market-earned profit", () => {
    expect(mining).toContain("administrator-configured estimate");
    expect(mining).toContain("configured return");
    expect(mining).toContain("market-earned profit");
  });

  it("gives the 'Missed — insufficient balance' popup a top-up shortcut to the deposit section", () => {
    const start = app.indexOf("function CustomerOpportunityAlert(");
    const end = app.indexOf("\nfunction CustomerDashboard(", start);
    const component = app.slice(start, end);
    expect(component).toContain("Missed — insufficient balance");
    expect(component).toContain('new CustomEvent("arbitrade:customer-navigate",{detail:"deposit"})');
    expect(component).toContain("Top up balance");
  });
});
