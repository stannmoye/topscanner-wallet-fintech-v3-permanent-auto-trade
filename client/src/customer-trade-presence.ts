// Stage G (#13): persistent trade presence.
//
// The transient pop-up can be minimised, scrolled away or closed by a view
// change, but a live trade must still be visibly present in the workspace. This
// module derives a compact, honest presence summary from the same durable server
// values the pop-up uses (the re-derived `popupStage` on the trade-backed offer).
// It never invents a result: it only names the stage that the server already
// recorded.

export type TradePresenceStage = "offered" | "debited" | "credited";
export type TradePresenceTone = "active" | "settling" | "settled" | "idle";

export type TradePresence = {
  active: boolean;
  stage: TradePresenceStage | null;
  tone: TradePresenceTone;
  label: string;
  detail: string;
};

const TRADE_PRESENCE_STAGES: readonly TradePresenceStage[] = [
  "offered",
  "debited",
  "credited",
];

export function normalizeTradePresenceStage(value: unknown): TradePresenceStage | null {
  const normalized = String(value ?? "").trim().toLowerCase();
  return (TRADE_PRESENCE_STAGES as readonly string[]).includes(normalized)
    ? (normalized as TradePresenceStage)
    : null;
}

export type TradePresenceInput = {
  /** The in-page pop-up is currently mounted and visible for this trade. */
  visible?: boolean;
  /** At least one durable, trade-backed opportunity exists for this customer. */
  hasTrade?: boolean;
  /** The server re-derived lifecycle stage for the primary trade. */
  popupStage?: unknown;
  /** The server-confirmed credit has posted. */
  creditPosted?: boolean;
  companyName?: string | null;
  tradeId?: string | null;
};

/**
 * Derive the persistent presence summary. `active` is true when the pop-up is
 * visible or a durable trade-backed opportunity exists; otherwise the workspace
 * is idle and the indicator renders nothing.
 */
export function deriveTradePresence(input: TradePresenceInput): TradePresence {
  const stage = normalizeTradePresenceStage(input.popupStage);
  const creditPosted = input.creditPosted === true || stage === "credited";
  const hasTrade = input.hasTrade === true;
  const active = input.visible === true || hasTrade;
  if (!active) {
    return {
      active: false,
      stage: null,
      tone: "idle",
      label: "No active trade",
      detail: "No durable trade is currently in progress.",
    };
  }
  const company = String(input.companyName ?? "").trim();
  const tradeId = String(input.tradeId ?? "").trim();
  const detail = [company, tradeId ? `Trade ${tradeId}` : ""].filter(Boolean).join(" · ")
    || "Durable server trade";
  if (creditPosted) {
    return { active: true, stage: "credited", tone: "settled", label: "Return credited", detail };
  }
  if (stage === "debited") {
    return { active: true, stage: "debited", tone: "settling", label: "Settlement pending", detail };
  }
  return { active: true, stage: stage ?? "offered", tone: "active", label: "Trade live", detail };
}
