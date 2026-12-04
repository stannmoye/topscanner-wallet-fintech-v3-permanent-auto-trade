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
