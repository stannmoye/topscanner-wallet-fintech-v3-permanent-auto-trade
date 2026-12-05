/**
 * Session cache for the Tender Bid desk head.
 *
 * The owner asked that the Tender Bid menu stop paying a full catalogue
 * round-trip every time its tab is opened: preload the newest rows as soon as the
 * customer is signed in, keep them in the browser session, and paint them the
 * instant the tab is switched to — while the rest of the catalogue streams in
 * behind. The rows live in `sessionStorage`, so they survive a reload in the same
 * tab (an already-signed-in customer keeps the instant paint) and are dropped on
 * sign-out.
 *
 * This is a first-paint optimisation only: the desk always reconciles the stored
 * rows against the live catalogue the moment it opens, so a stale head can never
 * be presented as current.
 */

/** Newest tender rows preloaded at sign-in for the instant first paint. */
export const TENDER_SESSION_HEAD_ROWS = 10;

const STORAGE_KEY = "wisebond-tender-desk-head";

/**
 * How long a stored head may be used. The desk replaces it with live rows the
 * moment it opens, so this only bounds how long an unopened, signed-in tab keeps
 * carrying a head that has never been refreshed.
 */
const MAX_AGE_MS = 30 * 60 * 1000;

type StoredHead = { savedAt: number; rows: unknown[] };

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/** Read the stored head, or null when absent, unreadable or expired. */
export function readTenderDeskHead<T = unknown>(): T[] | null {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredHead;
    if (!parsed || !Array.isArray(parsed.rows)) return null;
    if (typeof parsed.savedAt !== "number" || Date.now() - parsed.savedAt > MAX_AGE_MS) return null;
    return parsed.rows as T[];
  } catch {
    return null;
  }
}

/** Store the newest rows for the instant first paint. Never throws. */
export function writeTenderDeskHead(rows: unknown[]): void {
  const store = storage();
  if (!store) return;
  const head = Array.isArray(rows) ? rows.slice(0, TENDER_SESSION_HEAD_ROWS) : [];
  if (!head.length) return;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify({ savedAt: Date.now(), rows: head } satisfies StoredHead));
  } catch {
    // A blocked or full session store only means the desk loads normally.
  }
}

/** Drop the stored head (sign-out). */
export function clearTenderDeskHead(): void {
  const store = storage();
  if (!store) return;
  try { store.removeItem(STORAGE_KEY); } catch { /* nothing to clear */ }
}
