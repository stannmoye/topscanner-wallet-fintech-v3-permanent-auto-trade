// Bridges the customer wallet tiles to the dedicated deposit page.
//
// The customer portal switches sections through the "arbitrade:customer-navigate"
// browser event. A wallet tile therefore only records the currency it was opened
// for and dispatches that event; the deposit page reads the currency when it
// mounts. This mirrors withdrawal-navigation.ts so both wallet actions behave
// identically without threading a new prop through the large portal shell.
export const DEPOSIT_SECTION = "deposit";

let selectedDepositCurrency: string | null = null;

// Records the currency a wallet tile was opened for and asks the portal to show
// the deposit page.
export function requestWalletDeposit(currency: string) {
  const code = String(currency ?? "").trim().toUpperCase();
  if (code) selectedDepositCurrency = code;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("arbitrade:customer-navigate", { detail: DEPOSIT_SECTION }));
  }
}

// Reads (without clearing) the currency chosen by the most recent wallet tile so
// the deposit page opens pre-set to it. Defaults to USD when opened from the
// navigation menu instead of a specific wallet.
export function currentDepositCurrency(fallback = "USD") {
  return selectedDepositCurrency || fallback;
}
