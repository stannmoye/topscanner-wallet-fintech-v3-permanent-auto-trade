// Shared contract for the "Edit Content → Customer UI" string catalogue.
//
// The customer UI has no copy dictionary, so the admin editor cannot list the
// strings a page shows without help. The customer portal therefore reports a
// bounded, de-identified set of the static-looking strings it renders per page
// (see server/customerUiStrings.ts and client/src/lib/ui-override-engine.ts).
// The editor then shows those exact strings so the administrator picks one
// instead of guessing a substring.
//
// This module owns the filter so the client (what to send) and the server (what
// to store) agree on exactly what counts as catalogue-safe copy.

/** Longest single catalogue string we keep. */
export const MAX_CATALOG_STRING_LENGTH = 120;

/** Most distinct strings stored/reported for one page. */
export const MAX_CATALOG_STRINGS_PER_SECTION = 300;

const CURRENCY_SYMBOLS = /[$€£¥₿₹]/;

/** Collapse runs of whitespace to one space and trim. */
export function normalizeCatalogString(value: unknown): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_CATALOG_STRING_LENGTH);
}

/**
 * True when a rendered string looks like static interface copy rather than user
 * data. Numbers, e-mail addresses, URLs and currency amounts are rejected so the
 * catalogue never stores a customer's balances, identity or contact details.
 */
export function isCatalogableCustomerUiString(value: unknown): boolean {
  const text = normalizeCatalogString(value);
  if (text.length < 2) return false;
  if (!/[A-Za-z]{2}/.test(text)) return false; // at least two letters
  if (/[0-9]/.test(text)) return false; // amounts, ids, dates, phone numbers
  if (text.includes("@")) return false; // e-mail / handle
  if (/https?:\/\/|www\./i.test(text)) return false; // url
  if (CURRENCY_SYMBOLS.test(text)) return false; // money
  return true;
}

/** Normalise, filter, de-duplicate and cap a batch of candidate strings. */
export function sanitizeCustomerUiStrings(values: unknown): string[] {
  if (!Array.isArray(values)) return [];
  const seen = new Set<string>();
  const output: string[] = [];
  for (const value of values) {
    if (!isCatalogableCustomerUiString(value)) continue;
    const text = normalizeCatalogString(value);
    if (seen.has(text)) continue;
    seen.add(text);
    output.push(text);
    if (output.length >= MAX_CATALOG_STRINGS_PER_SECTION) break;
  }
  return output;
}
