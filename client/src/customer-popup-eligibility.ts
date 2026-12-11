const terminalEventStatuses = new Set(["DISMISSED", "EXPIRED", "FAILED", "WITHDRAWN", "TRADED", "SETTLED"]);
const deliverableStatuses = new Set(["delivered", "in_progress", "received", "rendered"]);
// A trade-backed pop-up is rebuilt on the server from the live trade row for as
// long as the trade is on (the "trade is still on" flag). Its pop-up event is
// already TRADED at the debit instant, so the terminal-event gate above must not
// hide it; the addressable lifecycle stage (offered -> debited -> credited) is
// the authority instead. The stage survives refresh and a new session because it
// is re-derived from the durable trade row, never from browser state.
const tradeBackedPopupStages = new Set(["debited", "credited"]);

function isTradeBackedCustomerPopup(offer: Record<string, unknown>): boolean {
  return tradeBackedPopupStages.has(String(offer.popupStage ?? "").trim().toLowerCase());
}

/**
 * The latest server feed, not a browser countdown, decides whether an alert
 * still owns the single-popup slot.
 */
export function isServerActiveCustomerPopupSlotOwner(offer: unknown): boolean {
  if (!offer || typeof offer !== "object") return false;
  const current = offer as Record<string, unknown>;
  if (String(current.offerStatus ?? "").trim().toLowerCase() !== "open") return false;
  if (String(current.expiryStatus ?? "").trim().toLowerCase() !== "active") return false;
  const eventStatus = String(current.eventStatus ?? "").trim().toUpperCase();
  const deliveryStatus = String(current.deliveryStatus ?? "").trim().toLowerCase();
  if (["dismissed", "expired"].includes(deliveryStatus)) return false;
  if (isTradeBackedCustomerPopup(current)) return true;
  return !terminalEventStatuses.has(eventStatus);
}

/** A fresh alert must correspond to a still-open persisted event that reached delivery. */
export function isFreshCustomerPopupCandidate(offer: Record<string, unknown>, now = Date.now()): boolean {
  if (offer.popupEligible !== true) return false;
  const eventStatus = String(offer.eventStatus ?? "").trim().toUpperCase();
  const deliveryStatus = String(offer.deliveryStatus ?? "").trim().toLowerCase();
  if (isTradeBackedCustomerPopup(offer)) {
    // While the trade is on, the pop-up event has already left the delivered
    // feed (TRADED at debit, SETTLED after credit); its debit/credit stage is
    // the only thing that distinguishes a still-live pop-up.
    if (eventStatus !== "TRADED" && eventStatus !== "SETTLED") return false;
  } else if (terminalEventStatuses.has(eventStatus) || !["DELIVERED", "NOTICED", "OPENED"].includes(eventStatus)) {
    return false;
  }
  if (!deliverableStatuses.has(deliveryStatus)) return false;
  if (deliveryStatus === "in_progress" && (typeof offer.deliveryLeaseToken !== "string" || !offer.deliveryLeaseToken.trim())) return false;
  if (String(offer.offerStatus ?? "").trim().toLowerCase() !== "open") return false;
  const closesAt = new Date(offer.closesAt as string | Date).getTime();
  return Number.isFinite(closesAt) && closesAt > now;
}
