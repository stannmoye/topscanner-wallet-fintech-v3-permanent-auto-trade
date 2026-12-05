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

// ---------------------------------------------------------------------------
// Cross-page catalogue finder
//
// The administrator editor must be able to answer "does this copy really exist,
// and where?" before it will accept a change. These pure helpers classify and
// rank a search against the catalogue so the client, the server and the tests
// all agree on what counts as an exact hit, a containing page, or merely a
// close (suggested) match.
// ---------------------------------------------------------------------------

/** Shortest query the catalogue finder accepts. */
export const MIN_CATALOG_SEARCH_QUERY_LENGTH = 2;

/** Longest query the catalogue finder accepts (matches the stored string cap). */
export const MAX_CATALOG_SEARCH_QUERY_LENGTH = MAX_CATALOG_STRING_LENGTH;

/** How similar a string must be to be offered as a "close" suggestion. */
export const CATALOG_CLOSE_MATCH_MIN_SIMILARITY = 0.62;

/** Most matches the finder returns in one response. */
export const MAX_CATALOG_SEARCH_RESULTS = 50;

/**
 * How a candidate matched the query:
 *   * `exact`    — the copy exists on a page exactly as typed;
 *   * `contains` — a page shows copy that contains the typed text;
 *   * `close`    — no page matches; the nearest copy is offered as a suggestion.
 */
export type CatalogMatchType = "exact" | "contains" | "close";

/** Normalise a search query the same way catalogue strings are normalised. */
export function normalizeCatalogSearchQuery(value: unknown): string {
  return normalizeCatalogString(value);
}

/** True when a query is long enough to run a catalogue search. */
export function isSearchableCatalogQuery(value: unknown): boolean {
  return normalizeCatalogSearchQuery(value).length >= MIN_CATALOG_SEARCH_QUERY_LENGTH;
}

/** Levenshtein edit distance, bounded by the (already length-capped) inputs. */
function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[b.length];
}

/**
 * Similarity of two strings in the range 0..1, taking the better of a
 * character-level score and a word-level overlap so reordered or partly
 * mistyped phrases still surface.
 */
export function catalogSimilarity(a: unknown, b: unknown): number {
  const x = normalizeCatalogString(a).toLowerCase();
  const y = normalizeCatalogString(b).toLowerCase();
  if (!x || !y) return 0;
  if (x === y) return 1;
  const charScore = 1 - levenshtein(x, y) / Math.max(x.length, y.length);
  const xTokens = new Set(x.split(" ").filter(Boolean));
  const yTokens = new Set(y.split(" ").filter(Boolean));
  let shared = 0;
  for (const token of xTokens) if (yTokens.has(token)) shared += 1;
  const union = new Set([...xTokens, ...yTokens]).size;
  const tokenScore = union ? shared / union : 0;
  return Math.max(charScore, tokenScore);
}

/** Classify one candidate against a normalised query. */
export function classifyCatalogMatch(query: unknown, candidate: unknown): CatalogMatchType | null {
  const q = normalizeCatalogString(query).toLowerCase();
  const c = normalizeCatalogString(candidate).toLowerCase();
  if (!q || !c) return null;
  if (c === q) return "exact";
  if (c.includes(q)) return "contains";
  return null;
}

/** A candidate row considered by the finder (the catalogue's stored shape). */
export interface CatalogSearchCandidate {
  section: string;
  stringText: string;
  seenCount: number;
  lastSeenAt: string;
}

/** A ranked finder result. `score` is 0..1 for display; ordering is by match type. */
export interface CatalogSearchMatch extends CatalogSearchCandidate {
  matchType: CatalogMatchType;
  score: number;
}

const MATCH_TYPE_ORDER: Record<CatalogMatchType, number> = { exact: 0, contains: 1, close: 2 };

/**
 * Classify and rank candidates for a query. Exact hits rank first, then pages
 * that contain the query, then the closest suggestions above the similarity
 * threshold. Ties break alphabetically so results are stable.
 */
export function rankCatalogSearch(
  query: unknown,
  candidates: readonly CatalogSearchCandidate[],
  limit: number = MAX_CATALOG_SEARCH_RESULTS,
): CatalogSearchMatch[] {
  const normalized = normalizeCatalogSearchQuery(query).toLowerCase();
  if (!normalized) return [];
  const matches: CatalogSearchMatch[] = [];
  for (const candidate of candidates) {
    const type = classifyCatalogMatch(normalized, candidate.stringText);
    if (type) {
      const score = type === "exact" ? 1 : 0.9;
      matches.push({ ...candidate, matchType: type, score });
      continue;
    }
    const score = catalogSimilarity(normalized, candidate.stringText);
    if (score >= CATALOG_CLOSE_MATCH_MIN_SIMILARITY) {
      matches.push({ ...candidate, matchType: "close", score });
    }
  }
  matches.sort((a, b) => {
    if (MATCH_TYPE_ORDER[a.matchType] !== MATCH_TYPE_ORDER[b.matchType]) {
      return MATCH_TYPE_ORDER[a.matchType] - MATCH_TYPE_ORDER[b.matchType];
    }
    if (b.score !== a.score) return b.score - a.score;
    return a.stringText.localeCompare(b.stringText);
  });
  const capped = Math.max(1, Math.min(limit, MAX_CATALOG_SEARCH_RESULTS));
  return matches.slice(0, capped);
}
