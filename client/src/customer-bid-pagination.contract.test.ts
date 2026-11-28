import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const stylesheet = readFileSync(new URL("./trading-experience.css", import.meta.url), "utf8");

const opportunitiesPage = app.slice(
  app.indexOf("function CustomerOpportunities("),
  app.indexOf("function CustomerConsoleMode("),
);

describe("customer bid catalogue pagination", () => {
  it("caps every catalogue list at six rows per page", () => {
    expect(app).toContain("const CUSTOMER_OPPORTUNITY_PAGE_SIZE=6;");
    expect(app).toContain("function useCustomerListPager<T>(items:T[],pageSize:number=CUSTOMER_OPPORTUNITY_PAGE_SIZE)");
    expect(opportunitiesPage).toContain("const offersPager=useCustomerListPager(offers);");
    expect(opportunitiesPage).toContain("const missedPager=useCustomerListPager(missed);");
    expect(opportunitiesPage).toContain("const tradesPager=useCustomerListPager(tradeList);");
    expect(opportunitiesPage).toContain("offersPager.visible.map");
    expect(opportunitiesPage).toContain("missedPager.visible.map");
    expect(opportunitiesPage).toContain("tradesPager.visible.map");
    expect(opportunitiesPage).not.toContain(".slice(0,30).map");
  });

  it("renders Previous/Next controls after each catalogue list", () => {
    expect(app).toContain("function CustomerListPagination(");
    const pagination = app.slice(
      app.indexOf("function CustomerListPagination("),
      app.indexOf("function CustomerOpportunities("),
    );
    expect(pagination).toContain("disabled={page<=0}>Previous</button>");
    expect(pagination).toContain("disabled={page>=pageCount-1}>Next</button>");
    expect(pagination).toContain('aria-current="page"');
    expect(opportunitiesPage).toContain("<CustomerListPagination page={offersPager.page}");
    expect(opportunitiesPage).toContain("<CustomerListPagination page={missedPager.page}");
    expect(opportunitiesPage).toContain("<CustomerListPagination page={tradesPager.page}");
  });

  it("lays catalogue rows two-per-row on phone widths", () => {
    const phone = stylesheet.slice(stylesheet.indexOf("@media (max-width: 760px)"));
    expect(phone).toContain(
      ".trading-opportunity-list { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }",
    );
    expect(stylesheet).toContain(".trading-opportunity-pagination");
  });
});
