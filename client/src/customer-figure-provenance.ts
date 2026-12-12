// Stage H (#H3): "source of truth" provenance for the customer pop-up.
//
// Every financial figure on the pop-up must be able to tell the customer where
// it came from. This module is pure — no React and no browser dependency. The
// caller supplies already-formatted display rows plus a small context, and gets
// back a descriptor naming the authoritative source for each figure.
//
// Two honesty rules drive the mapping:
//   1. Before the trade executes, a figure is only ever *configured* policy
//      (the package's contractual rate/capital) and is labelled as such.
//   2. Once the trade is on, the figure is a *recorded* durable server value
//      (the persisted trade row), and its recorded timestamp is surfaced.
// Nothing here computes or invents a market result.

export type FigureSourceKind = "recorded" | "configured" | "fx-snapshot" | "derived";

export const FIGURE_SOURCE_LABELS: Record<FigureSourceKind, string> = {
  recorded: "Server-recorded",
  configured: "Configured policy",
  "fx-snapshot": "FX snapshot",
  derived: "Derived in-app",
};

export function figureSourceLabel(kind: FigureSourceKind): string {
  return FIGURE_SOURCE_LABELS[kind] ?? FIGURE_SOURCE_LABELS.derived;
}

export type FigureSourceDescriptor = {
  source: FigureSourceKind;
  sourceLabel: string;
  field: string;
  recordedAt: string | null;
  note: string;
};

export type FigureProvenanceRow = { key: string; label: string; value: string };

export type FigureProvenanceContext = {
  debited: boolean;
  credited: boolean;
  debitedAt?: string | null;
  creditedAt?: string | null;
  fxProvider?: string | null;
  fxSourceDate?: string | null;
};

export type FigureProvenance = FigureProvenanceRow & FigureSourceDescriptor;

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function describeFigureSource(key: string, ctx: FigureProvenanceContext): FigureSourceDescriptor {
  const debited = ctx.debited === true;
  const credited = ctx.credited === true;
  const debitedAt = cleanText(ctx.debitedAt);
  const creditedAt = cleanText(ctx.creditedAt);
  switch (key) {
    case "entryCapital":
      return debited
        ? { source: "recorded", sourceLabel: figureSourceLabel("recorded"), field: "trade_positions.principalMinor", recordedAt: debitedAt, note: "The exact amount debited from your wallet, recorded on the trade." }
        : { source: "configured", sourceLabel: figureSourceLabel("configured"), field: "opportunity_offers.minimumMinor", recordedAt: null, note: "Configured entry capital for your active package; debited only when a trade is allocated." };
    case "profitReturn":
      return credited
        ? { source: "recorded", sourceLabel: figureSourceLabel("recorded"), field: "trade_positions.netProfitMinor", recordedAt: creditedAt, note: "The return actually recorded when the trade settled." }
        : { source: "configured", sourceLabel: figureSourceLabel("configured"), field: "opportunity_offers.configuredProfitRateBps", recordedAt: null, note: "Contractual return configured by the platform; a market result is never promised." };
    case "percentage":
      return { source: "configured", sourceLabel: figureSourceLabel("configured"), field: "opportunity_offers.configuredProfitRateBps", recordedAt: null, note: "The configured contractual rate, in basis points, for this package." };
    case "tradingCommission":
      return { source: "configured", sourceLabel: figureSourceLabel("configured"), field: "trade_positions.packageFeeRateBpsSnapshot", recordedAt: null, note: "The commission rate your package applied at allocation time." };
    case "commissionDue":
      return { source: "derived", sourceLabel: figureSourceLabel("derived"), field: "netProfitMinor × packageFeeRateBps", recordedAt: null, note: "Computed in-app from the return and the configured commission rate." };
    case "availableFunds":
      return { source: "recorded", sourceLabel: figureSourceLabel("recorded"), field: "balance_ledger (available)", recordedAt: null, note: "Your available wallet balance, read from the server ledger." };
    case "totalSettlement":
      return credited
        ? { source: "recorded", sourceLabel: figureSourceLabel("recorded"), field: "trade_positions.creditAmountMinor", recordedAt: creditedAt, note: "The total actually credited to your wallet when the trade settled." }
        : { source: "derived", sourceLabel: figureSourceLabel("derived"), field: "principalMinor + netProfitMinor", recordedAt: null, note: "Principal plus the configured return, shown before settlement is recorded." };
    case "fxRate":
      return { source: "fx-snapshot", sourceLabel: figureSourceLabel("fx-snapshot"), field: "fx_rate_snapshots.rate", recordedAt: cleanText(ctx.fxSourceDate), note: cleanText(ctx.fxProvider) ? `Rate captured from ${cleanText(ctx.fxProvider)} when the trade was funded.` : "Rate captured when the trade was funded." };
    default:
      return { source: "derived", sourceLabel: figureSourceLabel("derived"), field: "in-app", recordedAt: null, note: "Derived in-app from the values on this card." };
  }
}

export function buildFigureProvenance(rows: FigureProvenanceRow[], ctx: FigureProvenanceContext): FigureProvenance[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row) => Boolean(row) && typeof row.key === "string" && typeof row.label === "string" && typeof row.value === "string" && row.value.trim().length > 0)
    .map((row) => ({ ...row, ...describeFigureSource(row.key, ctx) }));
}
