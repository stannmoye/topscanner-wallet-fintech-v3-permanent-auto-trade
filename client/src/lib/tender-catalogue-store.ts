/**
 * Browser-memory window for the Tender Bid catalogue.
 *
 * The owner asked that the tender catalogue be served "from the customer browser
 * memory direct" so re-opening the menu is faster and the server does less work.
 * The desk therefore keeps a **bounded window** — the newest
 * `TENDER_DESK_SNAPSHOT_ROWS` tenders the server hands back with the catalogue
 * version — in the browser, so the grid paints instantly on return and the live
 * stream only fills in the remainder.
 *
 * Design constraints (chosen so a tiny browser is never frozen):
 *
 *   * **Bounded** — only a few hundred rows are ever stored, and the cap shrinks
 *     further on a low-memory device (`navigator.deviceMemory`), so the window
 *     can never grow without limit.
 *   * **Async** — it lives in IndexedDB, whose reads/writes never block the main
 *     thread, unlike `localStorage`/`sessionStorage` (synchronous, tiny quota)
 *     which would jank or throw on a large catalogue.
 *   * **Versioned** — the window carries the server's catalogue version, so a
 *     stale copy is refreshed rather than shown as current.
 *   * **Fail-soft** — every path is wrapped; when IndexedDB is unavailable
 *     (private mode, a locked-down engine) the module falls back to a small
 *     in-memory window, and it never throws into the desk.
 *
 * It is a first-paint optimisation throughout: the desk reconciles the window
 * against the live catalogue the moment it opens, so a stale window can never be
 * presented as current.
 */

/** A stored window: the catalogue version it belongs to and the rows for it. */
export type TenderCatalogueWindow = {
  version: string;
  savedAt: number;
  rows: unknown[];
};

/**
 * How long a stored window may be used before it is treated as too old to paint.
 * The desk revalidates against the server version the moment it opens, so this
 * only bounds how long an unopened, signed-in tab keeps carrying a window.
 */
export const TENDER_CATALOGUE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const DB_NAME = "wisebond-tender-catalogue";
const STORE_NAME = "windows";
const RECORD_KEY = "current";

/**
 * The row cap for this device. A low-memory phone keeps a smaller window so the
 * stored copy and the in-memory merge stay light; a desktop keeps the full
 * bounded window. `navigator.deviceMemory` is a coarse, best-effort hint, so it
 * only ever lowers the cap, never raises it.
 */
export function tenderCatalogueRowCap(): number {
  const memory = typeof navigator !== "undefined" ? (navigator as { deviceMemory?: number }).deviceMemory : undefined;
  if (typeof memory === "number" && memory > 0) {
    if (memory <= 2) return 150;
    if (memory <= 4) return 300;
  }
  return 500;
}

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== "undefined" && indexedDB !== null;
  } catch {
    return false;
  }
}

let databasePromise: Promise<IDBDatabase | null> | null = null;

/** Open (once) the window store; resolves to null when IndexedDB is unusable. */
function openDatabase(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (databasePromise) return databasePromise;
  databasePromise = new Promise<IDBDatabase | null>((resolve) => {
    let settled = false;
    const finish = (value: IDBDatabase | null) => { if (!settled) { settled = true; resolve(value); } };
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      request.onsuccess = () => finish(request.result);
      request.onerror = () => finish(null);
      request.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
  return databasePromise;
}

/** The in-memory fallback window (used when IndexedDB is unavailable). */
let memoryWindow: TenderCatalogueWindow | null = null;

function isUsable(value: unknown): value is TenderCatalogueWindow {
  if (!value || typeof value !== "object") return false;
  const window = value as TenderCatalogueWindow;
  if (typeof window.version !== "string" || typeof window.savedAt !== "number") return false;
  if (!Array.isArray(window.rows) || !window.rows.length) return false;
  return Date.now() - window.savedAt <= TENDER_CATALOGUE_MAX_AGE_MS;
}

function readRecord(db: IDBDatabase): Promise<unknown> {
  return new Promise((resolve) => {
    try {
      const request = db.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(RECORD_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function runWrite(db: IDBDatabase, work: (store: IDBObjectStore) => IDBRequest): Promise<void> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      work(tx.objectStore(STORE_NAME));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Read the stored window, or null when absent, expired, or unreadable. Never
 * throws — a failure simply means the desk streams the catalogue as before.
 */
export async function readTenderCatalogueWindow(): Promise<TenderCatalogueWindow | null> {
  try {
    const db = await openDatabase();
    if (!db) return isUsable(memoryWindow) ? memoryWindow : null;
    const stored = await readRecord(db);
    if (!stored) return isUsable(memoryWindow) ? memoryWindow : null;
    return isUsable(stored) ? stored : null;
  } catch {
    return isUsable(memoryWindow) ? memoryWindow : null;
  }
}

/**
 * Store the newest rows for this catalogue version, bounded by the device row
 * cap. Never throws and never rejects; a failure only costs the next open its
 * instant paint.
 */
export async function writeTenderCatalogueWindow(version: string, rows: unknown[]): Promise<void> {
  const capped = Array.isArray(rows) ? rows.slice(0, tenderCatalogueRowCap()) : [];
  if (!version || !capped.length) return;
  const record: TenderCatalogueWindow = { version, savedAt: Date.now(), rows: capped };
  memoryWindow = record;
  try {
    const db = await openDatabase();
    if (!db) return;
    await runWrite(db, (store) => store.put(record, RECORD_KEY));
  } catch {
    // The in-memory window is already set; IndexedDB is only the durable copy.
  }
}

/** Drop the stored window (sign-out). Never throws. */
export async function clearTenderCatalogueWindow(): Promise<void> {
  memoryWindow = null;
  try {
    const db = await openDatabase();
    if (!db) return;
    await runWrite(db, (store) => store.delete(RECORD_KEY));
  } catch {
    // Nothing to clear.
  }
}
