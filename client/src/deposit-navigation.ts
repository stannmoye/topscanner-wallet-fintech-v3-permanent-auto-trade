// Bridges the customer wallet tiles to the dedicated deposit page.
//
// The customer portal switches sections through the "arbitrade:customer-navigate"
// browser event. A wallet tile therefore only records the currency it was opened
// for and dispatches that event; the deposit page reads the currency when it
// mounts. This mirrors withdrawal-navigation.ts so both wallet actions behave
// identically without threading a new prop through the large portal shell.
export const DEPOSIT_SECTION = "deposit";

// Each currency owns a dedicated deposit page. Fiat currencies settle by bank
// transfer; crypto currencies show a permanent watch-only address. The two are
// never shown together.
export const FIAT_DEPOSIT_CURRENCIES = ["USD", "EUR", "GBP"] as const;
export const CRYPTO_DEPOSIT_CURRENCIES = ["BTC", "ETH", "USDT"] as const;

let selectedDepositCurrency: string | null = null;

// Notifies a mounted deposit page when a different wallet tile is chosen while
// the deposit section is already open, so it swaps to that currency's page.
const currencyListeners = new Set<(currency: string) => void>();

export function subscribeDepositCurrency(listener: (currency: string) => void): () => void {
  currencyListeners.add(listener);
  return () => {
    currencyListeners.delete(listener);
  };
}

// Records the currency a wallet tile was opened for and asks the portal to show
// the deposit page.
export function requestWalletDeposit(currency: string) {
  const code = String(currency ?? "").trim().toUpperCase();
  if (code) selectedDepositCurrency = code;
  if (typeof window !== "undefined") {
    if (code) {
      for (const listener of currencyListeners) {
        try {
          listener(code);
        } catch {
          // A listener must never break navigation.
        }
      }
    }
    window.dispatchEvent(new CustomEvent("arbitrade:customer-navigate", { detail: DEPOSIT_SECTION }));
  }
}

// Reads (without clearing) the currency chosen by the most recent wallet tile so
// the deposit page opens pre-set to it. Defaults to USD when opened from the
// navigation menu instead of a specific wallet.
export function currentDepositCurrency(fallback = "USD") {
  return selectedDepositCurrency || fallback;
}

// True when the currency belongs to the crypto deposit page (BTC/ETH/USDT).
export function isCryptoDepositCurrency(currency: string): boolean {
  return (CRYPTO_DEPOSIT_CURRENCIES as readonly string[]).includes(String(currency ?? "").trim().toUpperCase());
}

// ---------------------------------------------------------------------------
// Deposit address book
// ---------------------------------------------------------------------------
//
// The customer address book lets a customer keep a friendly label against each
// of their permanent per-chain deposit addresses so they can tell them apart at
// a glance. It is a purely local convenience: labels live in this browser only
// and are never sent to the server (the deposit address itself is derived from
// the platform public key and is unchanged).

const DEPOSIT_ADDRESS_BOOK_KEY = "arbitrade:deposit-address-book";

/** Read the saved chain → label map. Returns an empty map when unset or unreadable. */
export function readDepositAddressBook(): Record<string, string> {
  if (typeof window === "undefined" || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(DEPOSIT_ADDRESS_BOOK_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") return {};
    const book: Record<string, string> = {};
    for (const [chain, label] of Object.entries(parsed)) {
      const code = String(chain ?? "").trim().toUpperCase();
      const text = typeof label === "string" ? label.trim() : "";
      if (code && text) book[code] = text;
    }
    return book;
  } catch {
    return {};
  }
}

/** Set (or clear, when `label` is blank) one chain's saved label and return the new book. */
export function setDepositAddressLabel(chain: string, label: string): Record<string, string> {
  const code = String(chain ?? "").trim().toUpperCase();
  const text = String(label ?? "").trim();
  const book = readDepositAddressBook();
  if (!code) return book;
  if (text) book[code] = text;
  else delete book[code];
  if (typeof window !== "undefined" && window.localStorage) {
    try {
      window.localStorage.setItem(DEPOSIT_ADDRESS_BOOK_KEY, JSON.stringify(book));
    } catch {
      // A blocked/full storage must never break the deposit page.
    }
  }
  return book;
}
