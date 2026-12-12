import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildFigureProvenance,
  describeFigureSource,
  FIGURE_SOURCE_LABELS,
  figureSourceLabel,
  type FigureProvenanceContext,
} from "./customer-figure-provenance";

const appSource = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const stylesheet = readFileSync(new URL("./trading-experience.css", import.meta.url), "utf8");

const preTrade: FigureProvenanceContext = { debited: false, credited: false };
const debited: FigureProvenanceContext = { debited: true, credited: false, debitedAt: "2026-12-13T10:01:58.000Z" };
const credited: FigureProvenanceContext = { debited: true, credited: true, debitedAt: "2026-12-13T10:01:58.000Z", creditedAt: "2026-12-13T10:31:00.000Z" };

describe("figure provenance: source classification", () => {
  it("labels a figure as configured policy before the trade executes and recorded after", () => {
    const before = describeFigureSource("entryCapital", preTrade);
    expect(before.source).toBe("configured");
    expect(before.field).toBe("opportunity_offers.minimumMinor");
    expect(before.recordedAt).toBeNull();
    expect(before.note).toContain("Configured");

    const after = describeFigureSource("entryCapital", debited);
    expect(after.source).toBe("recorded");
    expect(after.field).toBe("trade_positions.principalMinor");
    expect(after.recordedAt).toBe("2026-12-13T10:01:58.000Z");
    expect(after.sourceLabel).toBe(FIGURE_SOURCE_LABELS.recorded);
  });

  it("moves the return and the settlement total from estimate to recorded only after settlement", () => {
    expect(describeFigureSource("profitReturn", debited).source).toBe("configured");
    expect(describeFigureSource("profitReturn", credited).source).toBe("recorded");
    expect(describeFigureSource("profitReturn", credited).field).toBe("trade_positions.netProfitMinor");

    expect(describeFigureSource("totalSettlement", debited).source).toBe("derived");
    expect(describeFigureSource("totalSettlement", credited).source).toBe("recorded");
    expect(describeFigureSource("totalSettlement", credited).recordedAt).toBe("2026-12-13T10:31:00.000Z");
  });

  it("attributes the commission to policy and the commission due to an in-app derivation", () => {
    expect(describeFigureSource("tradingCommission", preTrade).source).toBe("configured");
    expect(describeFigureSource("tradingCommission", preTrade).field).toBe("trade_positions.packageFeeRateBpsSnapshot");
    expect(describeFigureSource("commissionDue", preTrade).source).toBe("derived");
  });

  it("attributes the FX rate to the persisted snapshot with provider and source date", () => {
    const fx = describeFigureSource("fxRate", { debited: true, credited: false, fxProvider: "ECB", fxSourceDate: "2026-12-13" });
    expect(fx.source).toBe("fx-snapshot");
    expect(fx.field).toBe("fx_rate_snapshots.rate");
    expect(fx.recordedAt).toBe("2026-12-13");
    expect(fx.note).toContain("ECB");
  });

  it("falls back safely for an unknown figure and never throws on missing context", () => {
    const unknown = describeFigureSource("somethingNew", preTrade);
    expect(unknown.source).toBe("derived");
    expect(unknown.sourceLabel).toBe(figureSourceLabel("derived"));
    expect(figureSourceLabel("bogus" as never)).toBe(FIGURE_SOURCE_LABELS.derived);
    expect(() => describeFigureSource("entryCapital", {} as FigureProvenanceContext)).not.toThrow();
  });
});

describe("figure provenance: row assembly", () => {
  it("keeps display values and merges each row with its source descriptor", () => {
    const rows = buildFigureProvenance(
      [
        { key: "entryCapital", label: "Entry Capital", value: "$ 100.00" },
        { key: "availableFunds", label: "Available Funds", value: "$ 250.00" },
      ],
      preTrade,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ key: "entryCapital", label: "Entry Capital", value: "$ 100.00", source: "configured" });
    expect(rows[1]).toMatchObject({ key: "availableFunds", source: "recorded", field: "balance_ledger (available)" });
  });

  it("drops blank or malformed rows so an empty figure is never asserted", () => {
    const rows = buildFigureProvenance(
      [
        { key: "entryCapital", label: "Entry Capital", value: "$ 100.00" },
        { key: "profitReturn", label: "Profit Return", value: "   " },
        { key: "percentage", label: "Percentage", value: "" },
        null as never,
      ],
      credited,
    );
    expect(rows.map((row) => row.key)).toEqual(["entryCapital"]);
  });

  it("tolerates a non-array input by producing nothing", () => {
    expect(buildFigureProvenance(undefined as never, preTrade)).toEqual([]);
  });
});

describe("figure provenance: pop-up wiring and presentation", () => {
  it("renders a per-figure disclosure from the shared module", () => {
    expect(appSource).toContain('import { buildFigureProvenance } from "./customer-figure-provenance";');
    expect(appSource).toContain("const figureProvenance=buildFigureProvenance([");
    expect(appSource).toContain('{key:"entryCapital",label:"Entry Capital",value:requiredMoney}');
    expect(appSource).toContain('{key:"totalSettlement",label:"Total Settlement"');
    expect(appSource).toContain("{key:\"fxRate\",label:\"FX rate\"");
    expect(appSource).toContain("const provenanceId=`opportunity-provenance-");
    expect(appSource).toContain("Where these numbers come from");
    expect(appSource).toContain("reference-popup-provenance__toggle");
    expect(appSource).toContain('className={"reference-popup-provenance__row is-"+row.source}');
    expect(appSource).toContain("{row.sourceLabel}");
    expect(appSource).toContain("{row.field}");
  });

  it("styles the disclosure and distinguishes each source kind", () => {
    expect(stylesheet).toContain(".customer-portal .reference-popup-provenance {");
    expect(stylesheet).toContain(".customer-portal .reference-popup-provenance__chip {");
    expect(stylesheet).toContain(".customer-portal .reference-popup-provenance__row.is-recorded .reference-popup-provenance__chip");
    expect(stylesheet).toContain(".customer-portal .reference-popup-provenance__row.is-fx-snapshot .reference-popup-provenance__chip");
  });
});
