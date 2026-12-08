/**
 * Shared, framework-agnostic helpers for administrator data tables.
 *
 * These back the "Saved Views & Bulk Actions" console (roadmap item 16) but are
 * deliberately dependency-free so any admin table can reuse them: named view
 * presets stored in the browser, client paging, CSV serialisation and list
 * toggles.
 *
 * Nothing here touches the server. Saved views and local tags live in the
 * administrator's own browser (`localStorage`) only — they are annotations, not
 * server records. No value is fabricated anywhere in this module.
 */

export type SavedViewColumn = { key: string; label: string };

/** A named preset of filters + sort + column layout + page size. */
export type SavedView<F> = {
  id: string;
  name: string;
  filters: F;
  sort: string;
  pageSize: number;
  columns: string[];
};

export const SAVED_VIEWS_MAX = 12;
export const SAVED_VIEW_PAGE_SIZES = [25, 50, 100, 200] as const;
export const SAVED_VIEW_NAME_MAX = 60;

/** A stable-enough unique id for a browser-local view preset. */
export function createSavedViewId(): string {
  return `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function isSavedView(value: unknown): value is SavedView<Record<string, unknown>> {
  if (!value || typeof value !== "object") return false;
  const view = value as Record<string, unknown>;
  return (
    typeof view.id === "string" &&
    typeof view.name === "string" &&
    typeof view.sort === "string" &&
    typeof view.pageSize === "number" &&
    Array.isArray(view.columns) &&
    !!view.filters &&
    typeof view.filters === "object"
  );
}

/** Read the saved views for a table from this browser, dropping malformed rows. */
export function loadSavedViews<F>(storageKey: string): SavedView<F>[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isSavedView).slice(0, SAVED_VIEWS_MAX) as SavedView<F>[];
  } catch {
    return [];
  }
}

/** Persist the saved views for a table in this browser (best-effort). */
export function persistSavedViews<F>(storageKey: string, views: SavedView<F>[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(views.slice(0, SAVED_VIEWS_MAX)));
  } catch {
    // Storage unavailable (private mode or quota) — the view stays in memory only.
  }
}

export type Page<T> = { rows: T[]; page: number; pageCount: number; total: number };

/** Client-side paging over an already-fetched row set. Clamps page into range. */
export function paginate<T>(rows: T[], page: number, pageSize: number): Page<T> {
  const safeSize = pageSize > 0 ? Math.floor(pageSize) : 1;
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / safeSize));
  const safePage = Math.min(Math.max(1, Math.floor(page) || 1), pageCount);
  const start = (safePage - 1) * safeSize;
  return { rows: rows.slice(start, start + safeSize), page: safePage, pageCount, total };
}

/** Escape one CSV cell (RFC 4180: quote when it contains a comma, quote or newline). */
export function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Serialise the selected columns of the given rows to a CSV document. */
export function toCsv(columns: SavedViewColumn[], rows: Array<Record<string, unknown>>): string {
  const header = columns.map((column) => csvCell(column.label)).join(",");
  const body = rows.map((row) => columns.map((column) => csvCell(row[column.key])).join(","));
  return [header, ...body].join("\r\n");
}

/** Trigger a browser download of a CSV string. No server round-trip. */
export function downloadCsv(filename: string, csv: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** Add the id if absent, remove it if present. */
export function toggleInList(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((entry) => entry !== id) : [...list, id];
}
