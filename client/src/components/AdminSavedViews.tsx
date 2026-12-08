import { useEffect, useMemo, useState } from "react";
import { Check, Columns3, Download, RefreshCw, Save, Tag, X } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";
import { AnimatedNumber, Reveal } from "./MotionFeedback";
import {
  createSavedViewId,
  downloadCsv,
  loadSavedViews,
  paginate,
  persistSavedViews,
  toCsv,
  toggleInList,
  SAVED_VIEWS_MAX,
  SAVED_VIEW_NAME_MAX,
  SAVED_VIEW_PAGE_SIZES,
  type SavedView,
  type SavedViewColumn,
} from "../admin-data-table";
import "./admin-saved-views.css";

type CustomerRow = {
  id: number;
  name: string;
  email: string;
  package?: string;
  status?: string;
  accountState?: string;
  kyc?: boolean;
  withdrawals?: boolean;
  twofa?: boolean;
  emailVerified?: boolean;
  riskTier?: string;
  qualifyingDepositUsd?: number;
  createdAt?: string | Date;
};

type ViewFilters = { search: string; status: string; riskTier: string; kyc: string };

const STORAGE_KEY = "arbitrade.admin.savedViews.customers";
const TAGS_STORAGE_KEY = "arbitrade.admin.localTags.customers";

const ALL_COLUMNS: SavedViewColumn[] = [
  { key: "name", label: "Name" },
  { key: "email", label: "Email" },
  { key: "package", label: "Package" },
  { key: "status", label: "Status" },
  { key: "accountState", label: "Account state" },
  { key: "riskTier", label: "Risk tier" },
  { key: "kyc", label: "KYC" },
  { key: "emailVerified", label: "Email verified" },
  { key: "twofa", label: "2FA" },
  { key: "withdrawals", label: "Withdrawals" },
  { key: "qualifyingDepositUsd", label: "Qualifying USD" },
  { key: "createdAt", label: "Created" },
];
const ALL_COLUMN_KEYS = ALL_COLUMNS.map((column) => column.key);

const STATUS_OPTIONS = ["all", "active", "suspended", "restricted"];
const RISK_OPTIONS = ["all", "standard", "medium", "elevated", "high", "critical"];
const BOOLEAN_COLUMNS = new Set(["kyc", "emailVerified", "twofa", "withdrawals"]);

function formatBool(value: unknown) {
  return value ? "Yes" : "No";
}
function formatMoney(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "";
}
function formatWhen(value: unknown) {
  if (!value) return "";
  const date = new Date(value as string);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString() : "";
}
function displayCell(row: CustomerRow, key: string): string {
  const record = row as unknown as Record<string, unknown>;
  if (key === "qualifyingDepositUsd") return formatMoney(row.qualifyingDepositUsd);
  if (key === "createdAt") return formatWhen(row.createdAt);
  if (BOOLEAN_COLUMNS.has(key)) return formatBool(record[key]);
  const value = record[key];
  return value === null || value === undefined || value === "" ? "—" : String(value);
}

export function AdminSavedViews() {
  const directory = trpc.adminOperations.customers.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(30000, query.state.fetchFailureCount),
  });

  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [riskTier, setRiskTier] = useState("all");
  const [kyc, setKyc] = useState("all");
  const [sort, setSort] = useState("newest");
  const [pageSize, setPageSize] = useState<number>(SAVED_VIEW_PAGE_SIZES[0]);
  const [page, setPage] = useState(1);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(ALL_COLUMN_KEYS);
  const [selected, setSelected] = useState<number[]>([]);
  const [savedViews, setSavedViews] = useState<SavedView<ViewFilters>[]>([]);
  const [activeViewId, setActiveViewId] = useState<string | null>(null);
  const [viewName, setViewName] = useState("");
  const [tagInput, setTagInput] = useState("");
  const [tags, setTags] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState("");

  useEffect(() => {
    setSavedViews(loadSavedViews<ViewFilters>(STORAGE_KEY));
    try {
      const raw = window.localStorage.getItem(TAGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === "object") setTags(parsed as Record<string, string[]>);
      }
    } catch {
      // Local tags are best-effort only.
    }
  }, []);

  useEffect(() => {
    setPage(1);
  }, [search, status, riskTier, kyc, sort, pageSize]);

  const persistViews = (next: SavedView<ViewFilters>[]) => {
    setSavedViews(next);
    persistSavedViews(STORAGE_KEY, next);
  };
  const persistTags = (next: Record<string, string[]>) => {
    setTags(next);
    try {
      window.localStorage.setItem(TAGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage unavailable — the tag stays in memory only.
    }
  };

  const rows = (Array.isArray(directory.data) ? directory.data : []) as unknown as CustomerRow[];

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (status !== "all" && String(row.status || "").toLowerCase() !== status) return false;
      if (riskTier !== "all" && String(row.riskTier || "").toLowerCase() !== riskTier) return false;
      if (kyc === "verified" && !row.kyc) return false;
      if (kyc === "unverified" && row.kyc) return false;
      if (needle) {
        const haystack = `${row.name || ""} ${row.email || ""} ${row.package || ""}`.toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
  }, [rows, search, status, riskTier, kyc]);

  const sorted = useMemo(() => {
    const list = [...filtered];
    list.sort((a, b) => {
      switch (sort) {
        case "name":
          return String(a.name || "").localeCompare(String(b.name || ""));
        case "email":
          return String(a.email || "").localeCompare(String(b.email || ""));
        case "balance":
          return Number(b.qualifyingDepositUsd || 0) - Number(a.qualifyingDepositUsd || 0);
        case "status":
          return String(a.status || "").localeCompare(String(b.status || ""));
        default:
          return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
      }
    });
    return list;
  }, [filtered, sort]);

  const paged = paginate(sorted, page, pageSize);
  const columns = ALL_COLUMNS.filter((column) => visibleColumns.includes(column.key));
  const pageIds = paged.rows.map((row) => row.id);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));
  const selectedRows = sorted.filter((row) => selected.includes(row.id));

  const applyView = (view: SavedView<ViewFilters>) => {
    setSearch(view.filters.search);
    setStatus(view.filters.status);
    setRiskTier(view.filters.riskTier);
    setKyc(view.filters.kyc);
    setSort(view.sort);
    setPageSize((SAVED_VIEW_PAGE_SIZES as readonly number[]).includes(view.pageSize) ? view.pageSize : SAVED_VIEW_PAGE_SIZES[0]);
    const nextColumns = view.columns.filter((key) => ALL_COLUMN_KEYS.includes(key));
    setVisibleColumns(nextColumns.length ? nextColumns : ALL_COLUMN_KEYS);
    setActiveViewId(view.id);
    setMessage(`View "${view.name}" applied.`);
  };

  const saveCurrentView = () => {
    const name = viewName.trim();
    if (name.length < 2) {
      setMessage("Enter a view name of at least 2 characters before saving.");
      return;
    }
    if (savedViews.length >= SAVED_VIEWS_MAX) {
      setMessage(`You can keep up to ${SAVED_VIEWS_MAX} saved views. Delete one before adding another.`);
      return;
    }
    const view: SavedView<ViewFilters> = {
      id: createSavedViewId(),
      name: name.slice(0, SAVED_VIEW_NAME_MAX),
      filters: { search, status, riskTier, kyc },
      sort,
      pageSize,
      columns: visibleColumns,
    };
    persistViews([view, ...savedViews]);
    setActiveViewId(view.id);
    setViewName("");
    setMessage(`View "${view.name}" saved in this browser.`);
  };

  const deleteView = (id: string) => {
    persistViews(savedViews.filter((view) => view.id !== id));
    if (activeViewId === id) setActiveViewId(null);
  };

  const toggleRow = (id: number) => {
    setSelected((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));
  };
  const toggleAllOnPage = () => {
    setSelected((current) =>
      allPageSelected ? current.filter((id) => !pageIds.includes(id)) : Array.from(new Set([...current, ...pageIds])),
    );
  };

  const exportSelected = () => {
    if (selectedRows.length === 0) {
      setMessage("Select at least one customer to export.");
      return;
    }
    const records = selectedRows.map((row) => {
      const record: Record<string, unknown> = {};
      for (const column of columns) record[column.key] = displayCell(row, column.key);
      return record;
    });
    downloadCsv(`customers-selection-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(columns, records));
    setMessage(`Exported ${selectedRows.length} selected customer(s) to CSV.`);
  };

  const applyTag = () => {
    const tag = tagInput.trim();
    if (tag.length < 2) {
      setMessage("Enter a tag of at least 2 characters.");
      return;
    }
    if (selected.length === 0) {
      setMessage("Select at least one customer before tagging.");
      return;
    }
    const next = { ...tags };
    for (const id of selected) {
      const key = String(id);
      next[key] = Array.from(new Set([...(next[key] || []), tag]));
    }
    persistTags(next);
    setTagInput("");
    setMessage(`Applied the local tag "${tag}" to ${selected.length} customer(s).`);
  };

  const clearTag = (id: number, tag: string) => {
    const key = String(id);
    const next = { ...tags };
    const remaining = (next[key] || []).filter((entry) => entry !== tag);
    if (remaining.length) next[key] = remaining;
    else delete next[key];
    persistTags(next);
  };

  return (
    <Reveal className="sv">
      <div className="portal-page-top">
        <div>
          <div className="eyebrow">Data workspace · Saved views</div>
          <h1>Saved Views &amp; Bulk Actions</h1>
          <p>
            Save named filter, sort and column presets, choose which columns show, page the directory and bulk-export
            or tag selected customers. Every figure is read from the existing customer directory query.
          </p>
        </div>
      </div>

      <div className="sv-toolbar" role="group" aria-label="Saved view toolbar">
        <label className="sv-field">
          <span>Search</span>
          <input
            type="search"
            value={search}
            maxLength={120}
            placeholder="Name, email or package"
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
        <label className="sv-field">
          <span>Account status</span>
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            {STATUS_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option === "all" ? "All statuses" : option}
              </option>
            ))}
          </select>
        </label>
        <label className="sv-field">
          <span>Risk tier</span>
          <select value={riskTier} onChange={(event) => setRiskTier(event.target.value)}>
            {RISK_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option === "all" ? "All tiers" : option}
              </option>
            ))}
          </select>
        </label>
        <label className="sv-field">
          <span>KYC</span>
          <select value={kyc} onChange={(event) => setKyc(event.target.value)}>
            <option value="all">All</option>
            <option value="verified">Verified</option>
            <option value="unverified">Not verified</option>
          </select>
        </label>
        <label className="sv-field">
          <span>Sort</span>
          <select value={sort} onChange={(event) => setSort(event.target.value)}>
            <option value="newest">Newest first</option>
            <option value="name">Name A–Z</option>
            <option value="email">Email A–Z</option>
            <option value="balance">Qualifying USD (high → low)</option>
            <option value="status">Account status</option>
          </select>
        </label>
      </div>

      <div className="sv-views" role="group" aria-label="Saved views">
        <div className="sv-view-chips">
          {savedViews.length === 0 && <span className="sv-empty">No saved views yet — set filters, then save one below.</span>}
          {savedViews.map((view) => (
            <span className={`sv-view-chip${activeViewId === view.id ? " is-active" : ""}`} key={view.id}>
              <button type="button" className="sv-view-apply" onClick={() => applyView(view)}>
                {view.name}
              </button>
              <button
                type="button"
                className="sv-view-delete"
                aria-label={`Delete view ${view.name}`}
                onClick={() => deleteView(view.id)}
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
        <div className="sv-view-save">
          <input
            value={viewName}
            maxLength={SAVED_VIEW_NAME_MAX}
            placeholder="Name this view"
            onChange={(event) => setViewName(event.target.value)}
          />
          <button type="button" className="secondary-button" onClick={saveCurrentView} disabled={viewName.trim().length < 2}>
            <Save size={14} /> Save view
          </button>
        </div>
      </div>

      <div className="sv-columns" role="group" aria-label="Visible columns">
        <span className="sv-columns-head">
          <Columns3 size={14} /> Columns
        </span>
        {ALL_COLUMNS.map((column) => {
          const isVisible = visibleColumns.includes(column.key);
          return (
            <label className="sv-column-toggle" key={column.key}>
              <input
                type="checkbox"
                checked={isVisible}
                onChange={() => setVisibleColumns((current) => toggleInList(current, column.key))}
              />
              <span>{column.label}</span>
            </label>
          );
        })}
      </div>

      {selected.length > 0 && (
        <div className="sv-bulk" role="group" aria-label="Bulk actions">
          <span className="sv-bulk-count">
            <AnimatedNumber value={selected.length} /> selected
          </span>
          <input
            className="sv-bulk-tag"
            value={tagInput}
            maxLength={40}
            placeholder="Tag selected customers"
            onChange={(event) => setTagInput(event.target.value)}
          />
          <button type="button" className="secondary-button" onClick={applyTag} disabled={tagInput.trim().length < 2}>
            <Tag size={14} /> Apply tag
          </button>
          <button type="button" className="secondary-button" onClick={exportSelected}>
            <Download size={14} /> Export selected CSV
          </button>
          <button type="button" className="secondary-button" onClick={() => setSelected([])}>
            <X size={14} /> Clear selection
          </button>
        </div>
      )}

      {directory.isError && (
        <div className="sv-unavailable" role="alert">
          The customer directory could not be read, so saved views and bulk actions are unavailable. This panel is
          read-only and retries automatically.
        </div>
      )}

      <div className="sv-stats" role="group" aria-label="Directory counts">
        <div className="sv-stat">
          <span>Showing</span>
          <strong>
            <AnimatedNumber value={paged.rows.length} /> of <AnimatedNumber value={filtered.length} />
          </strong>
        </div>
        <div className="sv-stat">
          <span>In directory</span>
          <strong>
            <AnimatedNumber value={rows.length} />
          </strong>
        </div>
        <div className="sv-stat">
          <span>Saved views</span>
          <strong>
            <AnimatedNumber value={savedViews.length} /> / {SAVED_VIEWS_MAX}
          </strong>
        </div>
      </div>

      <div className="sv-table-wrap">
        <table className="sv-table">
          <thead>
            <tr>
              <th scope="col" className="sv-check">
                <input
                  type="checkbox"
                  aria-label="Select all rows on this page"
                  checked={allPageSelected}
                  onChange={toggleAllOnPage}
                  disabled={pageIds.length === 0}
                />
              </th>
              {columns.map((column) => (
                <th scope="col" key={column.key}>
                  {column.label}
                </th>
              ))}
              <th scope="col">Local tags</th>
            </tr>
          </thead>
          <tbody>
            {directory.isLoading && (
              <tr>
                <td className="sv-placeholder" colSpan={columns.length + 2} role="status">
                  <RefreshCw size={14} /> Loading directory…
                </td>
              </tr>
            )}
            {!directory.isLoading &&
              paged.rows.map((row) => (
                <tr key={row.id} className={selected.includes(row.id) ? "is-selected" : undefined}>
                  <td className="sv-check">
                    <input
                      type="checkbox"
                      aria-label={`Select ${row.name || row.email || row.id}`}
                      checked={selected.includes(row.id)}
                      onChange={() => toggleRow(row.id)}
                    />
                  </td>
                  {columns.map((column) => (
                    <td key={column.key}>{displayCell(row, column.key)}</td>
                  ))}
                  <td className="sv-tags">
                    {(tags[String(row.id)] || []).length === 0 && <span className="sv-empty">—</span>}
                    {(tags[String(row.id)] || []).map((tag) => (
                      <span className="sv-tag" key={tag}>
                        {tag}
                        <button type="button" aria-label={`Remove tag ${tag}`} onClick={() => clearTag(row.id, tag)}>
                          <X size={10} />
                        </button>
                      </span>
                    ))}
                  </td>
                </tr>
              ))}
            {!directory.isLoading && !directory.isError && paged.rows.length === 0 && (
              <tr>
                <td className="sv-placeholder" colSpan={columns.length + 2}>
                  No customers match the current view.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="sv-pagination" role="group" aria-label="Pagination">
        <label className="sv-field sv-page-size">
          <span>Rows per page</span>
          <select value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))}>
            {SAVED_VIEW_PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
        <div className="sv-page-controls">
          <button type="button" className="secondary-button" disabled={paged.page <= 1} onClick={() => setPage(paged.page - 1)}>
            Previous
          </button>
          <span className="sv-page-status">
            Page <AnimatedNumber value={paged.page} /> of <AnimatedNumber value={paged.pageCount} />
          </span>
          <button
            type="button"
            className="secondary-button"
            disabled={paged.page >= paged.pageCount}
            onClick={() => setPage(paged.page + 1)}
          >
            Next
          </button>
        </div>
      </div>

      <p className="sv-note" role="note">
        Saved views, column choices and tags are stored in <strong>this browser only</strong> (localStorage). A tag is a
        <strong> local annotation</strong> and <strong>does not change the customer record</strong> or sync between
        administrators. Paging and filtering run <strong>client-side</strong> over the existing full customer directory
        query — there is <strong>no server pagination endpoint</strong>, so every page shows rows already returned by the
        administrator directory query. Every displayed value is read from the database; no value is fabricated.
      </p>

      {message && (
        <div className="sv-message" role="status" aria-live="polite">
          <Check size={14} /> {message}
        </div>
      )}
    </Reveal>
  );
}
