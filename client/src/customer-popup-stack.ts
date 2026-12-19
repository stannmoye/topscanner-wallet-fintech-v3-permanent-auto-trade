// Stage G (#16): bounded multi-card stack presence (spec §10).
//
// The expanded pop-up renders one card at a time, but the workspace must not
// silently drop the other live trades: §10 requires that multiple active cards
// "use a bounded, responsive stack/list when more than one is active" and that a
// card "must not overwrite" another. This module collects the durable
// trade-backed cards from the same server feed the pop-up reads, bounds them to a
// fixed maximum, and reports the overflow count so the UI can say how many more
// are active. Ordering is deterministic (soonest close first) so the stack never
// flickers between polls.

// Finding #7: opportunities are serialised server-side (the next is generated only
// after the previous trade is settled and paid out), so at most one trade-backed
// card is ever live. The bound is therefore a hard cap of one visible pop-up so the
// workspace can never stack or pile multiple opportunities together.
export const MAX_ACTIVE_POPUP_CARDS = 1;

export type PopupStackStage = "offered" | "debited" | "credited";

export type PopupStackCard = {
  id: number;
  stage: PopupStackStage;
  tradeId: string | null;
  companyName: string | null;
  closesAt: string | null;
  amountMinor: number | null;
};

const POPUP_STACK_STAGES: readonly PopupStackStage[] = ["offered", "debited", "credited"];

export function normalizePopupStackStage(value: unknown): PopupStackStage | null {
  const normalized = String(value ?? "").trim().toLowerCase();
  return (POPUP_STACK_STAGES as readonly string[]).includes(normalized)
    ? (normalized as PopupStackStage)
    : null;
}

export type PopupStackSummary = {
  /** The bounded, deterministic list of active trade-backed cards. */
  cards: PopupStackCard[];
  /** How many active cards exceeded the bound (rendered as "+N more"). */
  overflow: number;
  /** The full count of active trade-backed cards before bounding. */
  total: number;
};

/**
 * Build the bounded set of active, trade-backed cards from a raw offer feed.
 * Only offers the server tagged with a lifecycle stage AND a durable trade
 * identity are considered; incomplete or malformed rows are ignored.
 */
export function collectActivePopupCards(
  offers: unknown,
  max: number = MAX_ACTIVE_POPUP_CARDS,
): PopupStackSummary {
  const bound = Number.isSafeInteger(max) && max > 0 ? Math.min(max, 10) : MAX_ACTIVE_POPUP_CARDS;
  const list = Array.isArray(offers) ? offers : [];
  const cards: PopupStackCard[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const offer = raw as Record<string, unknown>;
    const stage = normalizePopupStackStage(offer.popupStage);
    if (!stage) continue;
    const tradeBacked = offer.automaticTrade === true || Boolean(offer.tradeId);
    if (!tradeBacked) continue;
    const id = Number(offer.id);
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    const closesMs = new Date(String(offer.closesAt ?? "")).getTime();
    const amountMinorRaw = Number(offer.amountMinor);
    cards.push({
      id,
      stage,
      tradeId: offer.tradeId != null && String(offer.tradeId).trim() ? String(offer.tradeId).trim() : null,
      companyName: offer.companyDisplayName != null && String(offer.companyDisplayName).trim()
        ? String(offer.companyDisplayName).trim()
        : null,
      closesAt: Number.isFinite(closesMs) ? new Date(closesMs).toISOString() : null,
      amountMinor: Number.isSafeInteger(amountMinorRaw) && amountMinorRaw > 0 ? amountMinorRaw : null,
    });
  }
  cards.sort((left, right) => {
    if (left.closesAt && right.closesAt && left.closesAt !== right.closesAt) {
      return left.closesAt < right.closesAt ? -1 : 1;
    }
    return left.id - right.id;
  });
  return {
    cards: cards.slice(0, bound),
    overflow: Math.max(0, cards.length - bound),
    total: cards.length,
  };
}
