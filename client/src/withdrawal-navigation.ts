// Bridges the customer wallet tiles to the dedicated withdrawal page.
//
// The customer portal switches sections through the "arbitrade:customer-navigate"
// browser event. A wallet tile therefore only records the currency it was opened
// for and dispatches that event; the withdrawal page reads the currency when it
// mounts. Keeping this in one small module avoids threading a new prop through
// the (very large) portal shell.
export const WITHDRAW_SECTION = "withdraw";

let selectedWithdrawalCurrency: string | null = null;

// Records the currency a wallet tile was opened for and asks the portal to show
// the withdrawal page.
export function requestWalletWithdrawal(currency: string) {
  const code = String(currency ?? "").trim().toUpperCase();
  if (code) selectedWithdrawalCurrency = code;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("arbitrade:customer-navigate", { detail: WITHDRAW_SECTION }));
  }
}

// Reads (without clearing) the currency chosen by the most recent wallet tile so
// the withdrawal page opens pre-set to it. Defaults to USD when opened from the
// navigation menu instead of a specific wallet.
export function currentWithdrawalCurrency(fallback = "USD") {
  return selectedWithdrawalCurrency || fallback;
}

// ---------------------------------------------------------------------------
// Saved withdrawal destinations
// ---------------------------------------------------------------------------
//
// The withdrawal wizard lets a customer save the destinations they withdraw to
// so the same bank account or crypto address can be reused without retyping it.
// Destinations are stored in this browser only and are never sent anywhere until
// the customer submits a withdrawal request. Each entry mirrors the structured
// fields the form already collects, so selecting one simply repopulates the form.

export type SavedWithdrawalDestinationType = "bank_transfer" | "crypto_transfer";

export type SavedWithdrawalDestination = {
  id: string;
  currency: string;
  type: SavedWithdrawalDestinationType;
  label: string;
  /** Crypto fields (when type is `crypto_transfer`). */
  network?: string;
  address?: string;
  /** Bank fields (when type is `bank_transfer`). */
  beneficiaryName?: string;
  bankName?: string;
  accountNumber?: string;
  swiftCode?: string;
  bankCountry?: string;
  savedAt: string;
};

const SAVED_DESTINATIONS_KEY = "arbitrade:withdrawal-destinations";

function destinationIdentity(entry: Omit<SavedWithdrawalDestination, "savedAt" | "id">): string {
  const tail = entry.type === "crypto_transfer"
    ? `${String(entry.network ?? "").trim()}|${String(entry.address ?? "").trim()}`
    : `${String(entry.beneficiaryName ?? "").trim()}|${String(entry.bankName ?? "").trim()}|${String(entry.accountNumber ?? "").trim()}|${String(entry.swiftCode ?? "").trim()}|${String(entry.bankCountry ?? "").trim()}`;
  return `${entry.type}:${String(entry.currency ?? "").trim().toUpperCase()}:${tail}`;
}

/** Read the saved destinations, optionally filtered to one currency. Never throws. */
export function listSavedWithdrawalDestinations(currency?: string): SavedWithdrawalDestination[] {
  if (typeof window === "undefined" || !window.localStorage) return [];
  let rows: SavedWithdrawalDestination[] = [];
  try {
    const raw = window.localStorage.getItem(SAVED_DESTINATIONS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      rows = parsed.filter((entry): entry is SavedWithdrawalDestination => Boolean(entry) && typeof entry === "object" && typeof (entry as SavedWithdrawalDestination).id === "string");
    }
  } catch {
    rows = [];
  }
  if (!currency) return rows;
  const code = String(currency).trim().toUpperCase();
  return rows.filter((entry) => String(entry.currency).toUpperCase() === code);
}

function writeSavedDestinations(rows: SavedWithdrawalDestination[]): SavedWithdrawalDestination[] {
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      window.localStorage.setItem(SAVED_DESTINATIONS_KEY, JSON.stringify(rows));
    } catch {
      // A blocked/full storage must never break the withdrawal page.
    }
  }
  return rows;
}

/** Upsert a destination (keyed by type + currency + details) and return every saved row. */
export function saveWithdrawalDestination(entry: Omit<SavedWithdrawalDestination, "id" | "savedAt">): SavedWithdrawalDestination[] {
  const currency = String(entry.currency ?? "").trim().toUpperCase();
  if (!currency) return listSavedWithdrawalDestinations();
  const candidate: Omit<SavedWithdrawalDestination, "savedAt"> = {
    ...entry,
    currency,
    id: destinationIdentity({ ...entry, currency }),
    label: String(entry.label ?? "").trim() || `${currency} ${entry.type === "crypto_transfer" ? "wallet" : "bank"} destination`,
  };
  const rows = listSavedWithdrawalDestinations();
  const saved: SavedWithdrawalDestination = { ...candidate, savedAt: new Date().toISOString() };
  const next = [saved, ...rows.filter((row) => row.id !== candidate.id)];
  writeSavedDestinations(next);
  return next;
}

/** Remove one destination by id and return every remaining row. */
export function removeWithdrawalDestination(id: string): SavedWithdrawalDestination[] {
  const next = listSavedWithdrawalDestinations().filter((row) => row.id !== id);
  writeSavedDestinations(next);
  return next;
}
