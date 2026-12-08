import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle, Ban, BadgeCheck, BellRing, Building2, Check, CheckCircle2, ChevronRight, Download,
  Filter, KeyRound, Mail, Pencil, Plus, RefreshCw, Save, Search, ShieldAlert, ShieldCheck, Trash2,
  ToggleLeft, ToggleRight, UserRound, Users, X,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";
import "../admin-customers.css";

type TierAssignment = {
  packageId: number;
  packageName: string;
  status: string;
  termsVersion: number;
  qualifyingBalanceUsd: number;
  startsAt?: string | Date | null;
  expiresAt?: string | Date | null;
};

type CustomerRow = {
  id: number;
  name: string;
  email: string;
  package: string;
  assignedTierDetails?: TierAssignment[];
  qualifyingDepositUsd?: number;
  status: string;
  accountState: string;
  kyc: boolean;
  withdrawals: boolean;
  twofa: boolean;
  emailVerified: boolean;
  riskTier: string;
  adminNote?: string;
  companyCountryRestrictions?: string[];
  createdAt?: string | Date;
};

type StatusValue = "all" | "active" | "suspended" | "restricted";
type SortKey = "newest" | "name" | "email" | "balance" | "status";
type MessageKind = "success" | "error";

type ConfirmState = {
  title: string;
  body: string;
  confirmLabel: string;
  tone: "danger" | "warning";
  run: () => void;
};

const STATUS_META: Record<string, { label: string; tone: string }> = {
  active: { label: "Active", tone: "ok" },
  suspended: { label: "Suspended", tone: "danger" },
  restricted: { label: "Restricted", tone: "warn" },
};
const RISK_TIERS = ["standard", "medium", "elevated", "high", "critical"];
const SORT_OPTIONS: { id: SortKey; label: string }[] = [
  { id: "newest", label: "Newest first" },
  { id: "name", label: "Name A–Z" },
  { id: "email", label: "Email A–Z" },
  { id: "balance", label: "Qualifying USD (high → low)" },
  { id: "status", label: "Account status" },
];

function statusMeta(status: string) {
  return STATUS_META[String(status || "active").toLowerCase()] ?? { label: status || "Active", tone: "neutral" };
}
function riskRank(tier: string) {
  return ({ critical: 4, high: 3, elevated: 2, medium: 1 } as Record<string, number>)[String(tier || "").toLowerCase()] ?? 0;
}
function initials(row: CustomerRow) {
  const source = (row.name || row.email || "C").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : source.slice(0, 2)).toUpperCase();
}
function formatUsd(value: unknown) {
  return Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function formatDate(value: unknown) {
  if (!value) return "—";
  const date = new Date(value as string);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : "—";
}
function csvCell(value: unknown) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function AdminCustomers() {
  const q = trpc.adminOperations.customers.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(5000, query.state.fetchFailureCount),
  });
  const companySummary = trpc.companyCatalogueReference.summary.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(30000, query.state.fetchFailureCount),
  });

  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<MessageKind>("success");
  const notify = (kind: MessageKind, text: string) => { setMessageKind(kind); setMessage(text); };

  const create = trpc.adminOperations.createCustomer.useMutation({
    onSuccess: () => { q.refetch(); setShowCreate(false); setForm({ name: "", email: "", password: "" }); notify("success", "Customer account created."); },
    onError: (error) => notify("error", error.message),
  });
  const update = trpc.adminOperations.updateCustomer.useMutation({
    onSuccess: () => { q.refetch(); setEditing(null); notify("success", "Customer profile updated."); },
    onError: (error) => notify("error", error.message),
  });
  const controls = trpc.adminOperations.updateCustomerControls.useMutation({
    onSuccess: () => q.refetch(),
    onError: (error) => notify("error", error.message),
  });
  const remove = trpc.adminOperations.deleteCustomer.useMutation({
    onError: (error) => notify("error", error.message),
  });
  const bulkRemove = trpc.adminOperations.deleteCustomers.useMutation({
    onError: (error) => notify("error", error.message),
  });

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusValue>("all");
  const [riskFilter, setRiskFilter] = useState("all");
  const [packageFilter, setPackageFilter] = useState("all");
  const [sortKey, setSortKey] = useState<SortKey>("newest");
  const [selected, setSelected] = useState<Set<number>>(new Set());

  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [editing, setEditing] = useState<CustomerRow | null>(null);
  const [editForm, setEditForm] = useState({ name: "", email: "" });

  const [drawerId, setDrawerId] = useState<number | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [restrictionDraft, setRestrictionDraft] = useState("");
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);

  const rows = useMemo(() => (q.data ?? []) as unknown as CustomerRow[], [q.data]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setConfirmState(null);
      setShowCreate(false);
      setEditing(null);
      setDrawerId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const drawerCustomer = useMemo(() => rows.find((row) => row.id === drawerId) ?? null, [rows, drawerId]);

  useEffect(() => {
    if (!drawerCustomer) return;
    setNoteDraft(drawerCustomer.adminNote || "");
    setRestrictionDraft((drawerCustomer.companyCountryRestrictions || []).join(", "));
    // Only reseed drafts when a different customer is opened, never while typing.
  }, [drawerId]); // eslint-disable-line react-hooks/exhaustive-deps

  const packageOptions = useMemo(
    () => Array.from(new Set(rows.map((row) => row.package).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [rows],
  );
  const riskOptions = useMemo(
    () => Array.from(new Set([...RISK_TIERS, ...rows.map((row) => row.riskTier || "standard")])).sort((a, b) => riskRank(b) - riskRank(a) || a.localeCompare(b)),
    [rows],
  );

  const stats = useMemo(() => ({
    total: rows.length,
    active: rows.filter((row) => (row.accountState || row.status) === "active").length,
    suspended: rows.filter((row) => (row.accountState || row.status) === "suspended").length,
    restricted: rows.filter((row) => (row.accountState || row.status) === "restricted").length,
    unverified: rows.filter((row) => !row.emailVerified).length,
  }), [rows]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    const list = rows.filter((row) => {
      const status = row.accountState || row.status;
      if (statusFilter !== "all" && status !== statusFilter) return false;
      if (riskFilter !== "all" && (row.riskTier || "standard") !== riskFilter) return false;
      if (packageFilter !== "all" && row.package !== packageFilter) return false;
      if (term) {
        const haystack = `${row.name} ${row.email} ${row.id}`.toLowerCase();
        if (!haystack.includes(term)) return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      if (sortKey === "name") return (a.name || "").localeCompare(b.name || "");
      if (sortKey === "email") return (a.email || "").localeCompare(b.email || "");
      if (sortKey === "balance") return Number(b.qualifyingDepositUsd || 0) - Number(a.qualifyingDepositUsd || 0);
      if (sortKey === "status") return (a.accountState || "").localeCompare(b.accountState || "");
      const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return bTime - aTime;
    });
  }, [rows, search, statusFilter, riskFilter, packageFilter, sortKey]);

  const filtersActive = Boolean(search.trim()) || statusFilter !== "all" || riskFilter !== "all" || packageFilter !== "all";
  const visibleIds = filtered.map((row) => row.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));

  const toggleSelect = (id: number) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleSelectAll = () => setSelected((current) => {
    if (allVisibleSelected) {
      const next = new Set(current);
      visibleIds.forEach((id) => next.delete(id));
      return next;
    }
    return new Set([...current, ...visibleIds]);
  });
  const clearFilters = () => { setSearch(""); setStatusFilter("all"); setRiskFilter("all"); setPackageFilter("all"); };

  const beginEdit = (row: CustomerRow) => { setEditing(row); setEditForm({ name: row.name, email: row.email }); };
  const openDrawer = (row: CustomerRow) => setDrawerId(row.id);
  const closeDrawer = () => setDrawerId(null);

  const setStatus = (row: CustomerRow, accountStatus: "active" | "suspended" | "restricted") => {
    controls.mutate({ userId: row.id, accountStatus }, {
      onSuccess: () => { q.refetch(); notify("success", `${row.name} is now ${statusMeta(accountStatus).label.toLowerCase()}.`); },
    });
  };

  const runBulkStatus = (accountStatus: "active" | "suspended" | "restricted") => {
    const ids = Array.from(selected);
    ids.forEach((userId) => controls.mutate({ userId, accountStatus }));
    notify("success", `${ids.length} customer${ids.length === 1 ? "" : "s"} queued for ${statusMeta(accountStatus).label.toLowerCase()}.`);
  };

  const requestDelete = (row: CustomerRow) => setConfirmState({
    title: `Permanently delete ${row.name || row.email}?`,
    body: "This permanently erases the customer and every record stored against them — identity, sessions, KYC, wallets, ledger entries, trades, support tickets, tender bids and API access. Deletion cannot be undone.",
    confirmLabel: "Delete permanently",
    tone: "danger",
    run: () => remove.mutate({ userId: row.id }, {
      onSuccess: () => { q.refetch(); setSelected((current) => { const next = new Set(current); next.delete(row.id); return next; }); notify("success", `${row.name || row.email} and all associated data were deleted.`); },
    }),
  });

  const requestBulkDelete = () => setConfirmState({
    title: `Permanently delete ${selected.size} customer${selected.size === 1 ? "" : "s"}?`,
    body: "This permanently erases the selected customers and every record stored against them — identity, sessions, KYC, wallets, ledger entries, trades, support tickets, tender bids and API access. Deletion cannot be undone.",
    confirmLabel: `Delete ${selected.size} permanently`,
    tone: "danger",
    run: () => {
      const ids = Array.from(selected);
      bulkRemove.mutate({ userIds: ids }, {
        onSuccess: (result) => {
          q.refetch();
          const failedIds = new Set(result.failed.map((entry) => entry.userId));
          setSelected((current) => { const next = new Set(current); for (const id of ids) if (!failedIds.has(id)) next.delete(id); return next; });
          if (result.failedCount === 0) {
            notify("success", `${result.deletedCount} customer${result.deletedCount === 1 ? "" : "s"} and all associated data were deleted.`);
          } else if (result.deletedCount === 0) {
            notify("error", `No accounts were deleted. ${result.failed[0]?.message ?? ""}`.trim());
          } else {
            notify("error", `${result.deletedCount} deleted, ${result.failedCount} could not be deleted: ${result.failed[0]?.message ?? ""}`.trim());
          }
        },
      });
    },
  });

  const saveNote = () => {
    if (!drawerCustomer) return;
    controls.mutate({ userId: drawerCustomer.id, adminNote: noteDraft }, {
      onSuccess: () => { q.refetch(); notify("success", `Internal note saved for ${drawerCustomer.name}.`); },
    });
  };
  const saveRestrictions = () => {
    if (!drawerCustomer) return;
    const countries = restrictionDraft.split(",").map((value) => value.trim()).filter(Boolean);
    controls.mutate({ userId: drawerCustomer.id, companyCountryRestrictions: countries }, {
      onSuccess: () => { q.refetch(); notify("success", `Company access updated for ${drawerCustomer.name}.`); },
    });
  };
  const setRiskTier = (row: CustomerRow, riskTier: string) => {
    controls.mutate({ userId: row.id, riskTier }, {
      onSuccess: () => { q.refetch(); notify("success", `${row.name} risk tier set to ${riskTier}.`); },
    });
  };

  const exportCsv = () => {
    const header = ["ID", "Name", "Email", "Package", "Status", "Risk tier", "KYC required", "2FA required", "Email verified", "Qualifying USD", "Created"];
    const lines = [header.join(",")];
    for (const row of filtered) {
      lines.push([
        row.id, row.name, row.email, row.package, row.accountState || row.status, row.riskTier || "standard",
        row.kyc ? "yes" : "no", row.twofa ? "yes" : "no", row.emailVerified ? "yes" : "no",
        Number(row.qualifyingDepositUsd || 0).toFixed(2), row.createdAt ? new Date(row.createdAt).toISOString() : "",
      ].map(csvCell).join(","));
    }
    const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `customers-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    notify("success", `Exported ${filtered.length} customer record${filtered.length === 1 ? "" : "s"} to CSV.`);
  };

  return (
    <div className="ac-page">
      <header className="ac-head">
        <div className="ac-head-copy">
          <div className="eyebrow">Database-backed customer administration</div>
          <h1>Customer directory</h1>
          <p>{stats.total} account{stats.total === 1 ? "" : "s"} · search, filter, edit, suspend, export and review every customer from one console.</p>
        </div>
        <div className="ac-head-actions">
          <button type="button" className="ac-button ghost" onClick={() => q.refetch()} disabled={q.isFetching}>
            <RefreshCw size={15} className={q.isFetching ? "ac-spin" : ""} /> Refresh
          </button>
          <button type="button" className="ac-button ghost" onClick={exportCsv} disabled={!filtered.length}>
            <Download size={15} /> Export CSV
          </button>
          <button type="button" className="ac-button primary" onClick={() => setShowCreate((open) => !open)}>
            <Plus size={15} /> Add customer
          </button>
        </div>
      </header>

      {message && (
        <div className={`ac-banner ${messageKind}`} role={messageKind === "error" ? "alert" : "status"} aria-live="polite">
          {messageKind === "error" ? <AlertTriangle size={15} /> : <ShieldCheck size={15} />}
          <span>{message}</span>
          <button type="button" aria-label="Dismiss message" onClick={() => setMessage("")}><X size={14} /></button>
        </div>
      )}

      <section className="ac-stats" aria-label="Customer summary">
        <button type="button" className={`ac-stat ${statusFilter === "all" ? "is-active" : ""}`} onClick={() => setStatusFilter("all")}>
          <span className="ac-stat-icon"><Users size={17} /></span>
          <span className="ac-stat-value">{stats.total}</span>
          <span className="ac-stat-label">All customers</span>
        </button>
        <button type="button" className={`ac-stat tone-ok ${statusFilter === "active" ? "is-active" : ""}`} onClick={() => setStatusFilter("active")}>
          <span className="ac-stat-icon"><CheckCircle2 size={17} /></span>
          <span className="ac-stat-value">{stats.active}</span>
          <span className="ac-stat-label">Active</span>
        </button>
        <button type="button" className={`ac-stat tone-danger ${statusFilter === "suspended" ? "is-active" : ""}`} onClick={() => setStatusFilter("suspended")}>
          <span className="ac-stat-icon"><Ban size={17} /></span>
          <span className="ac-stat-value">{stats.suspended}</span>
          <span className="ac-stat-label">Suspended</span>
        </button>
        <button type="button" className={`ac-stat tone-warn ${statusFilter === "restricted" ? "is-active" : ""}`} onClick={() => setStatusFilter("restricted")}>
          <span className="ac-stat-icon"><ShieldAlert size={17} /></span>
          <span className="ac-stat-value">{stats.restricted}</span>
          <span className="ac-stat-label">Restricted</span>
        </button>
        <button type="button" className={`ac-stat tone-muted ${riskFilter === "high" ? "is-active" : ""}`} onClick={() => setRiskFilter(riskFilter === "high" ? "all" : "high")}>
          <span className="ac-stat-icon"><BadgeCheck size={17} /></span>
          <span className="ac-stat-value">{stats.unverified}</span>
          <span className="ac-stat-label">Email unverified</span>
        </button>
      </section>

      <section className="ac-toolbar" aria-label="Search and filter customers">
        <label className="ac-field ac-search">
          <Search size={15} />
          <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by name, email or account ID" aria-label="Search customers" />
          {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}><X size={13} /></button>}
        </label>
        <label className="ac-field">
          <Filter size={14} />
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as StatusValue)} aria-label="Filter by account status">
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
            <option value="restricted">Restricted</option>
          </select>
        </label>
        <label className="ac-field">
          <ShieldAlert size={14} />
          <select value={riskFilter} onChange={(event) => setRiskFilter(event.target.value)} aria-label="Filter by risk tier">
            <option value="all">All risk tiers</option>
            {riskOptions.map((tier) => <option key={tier} value={tier}>{tier}</option>)}
          </select>
        </label>
        <label className="ac-field">
          <Building2 size={14} />
          <select value={packageFilter} onChange={(event) => setPackageFilter(event.target.value)} aria-label="Filter by package">
            <option value="all">All packages</option>
            {packageOptions.map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label className="ac-field">
          <select value={sortKey} onChange={(event) => setSortKey(event.target.value as SortKey)} aria-label="Sort customers">
            {SORT_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
        </label>
        {filtersActive && <button type="button" className="ac-button ghost small" onClick={clearFilters}><X size={13} /> Clear</button>}
        <span className="ac-result-count">{filtered.length} of {stats.total} shown</span>
      </section>

      {selected.size > 0 && (
        <section className="ac-bulkbar" aria-label="Bulk actions">
          <label className="ac-check">
            <input type="checkbox" checked={allVisibleSelected} onChange={toggleSelectAll} /> {selected.size} selected
          </label>
          <div className="ac-bulk-actions">
            <button type="button" className="ac-button ghost small" disabled={controls.isPending} onClick={() => runBulkStatus("active")}><Check size={13} /> Reactivate</button>
            <button type="button" className="ac-button warn small" disabled={controls.isPending} onClick={() => runBulkStatus("suspended")}><Ban size={13} /> Suspend</button>
            <button type="button" className="ac-button warn small" disabled={controls.isPending} onClick={() => runBulkStatus("restricted")}><ShieldAlert size={13} /> Restrict</button>
            <button type="button" className="ac-button danger small" disabled={bulkRemove.isPending} onClick={requestBulkDelete}><Trash2 size={13} /> {bulkRemove.isPending ? "Deleting…" : "Delete"}</button>
            <button type="button" className="ac-button ghost small" onClick={() => setSelected(new Set())}>Clear selection</button>
          </div>
        </section>
      )}

      {showCreate && (
        <section className="ac-inline-card" aria-label="Create customer">
          <div className="eyebrow">Create account</div>
          <h2>New customer</h2>
          <div className="ac-form-grid">
            <label>Full name<input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Jane Customer" /></label>
            <label>Email<input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="jane@example.com" /></label>
            <label>Initial password<input type="password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder="At least 10 characters" /></label>
          </div>
          <div className="ac-inline-actions">
            <button type="button" className="ac-button primary" disabled={create.isPending || form.name.trim().length < 2 || !form.email.includes("@") || form.password.length < 10} onClick={() => create.mutate(form)}>
              {create.isPending ? "Creating…" : "Create customer"} <Check size={14} />
            </button>
            <button type="button" className="ac-button ghost" onClick={() => setShowCreate(false)}>Cancel</button>
          </div>
        </section>
      )}

      {q.isLoading && <div className="ac-empty" role="status"><span className="ac-spin"><RefreshCw size={20} /></span><strong>Loading customer directory…</strong></div>}
      {q.isError && !q.isLoading && <div className="ac-empty error" role="alert"><AlertTriangle size={22} /><strong>The customer directory could not be loaded.</strong><span>{q.error.message}</span></div>}

      {!q.isLoading && !q.isError && (
        <section className="ac-grid" aria-label="Customers">
          {filtered.map((row) => {
            const status = row.accountState || row.status;
            const meta = statusMeta(status);
            const isSelected = selected.has(row.id);
            return (
              <article className={`ac-card ${isSelected ? "is-selected" : ""}`} key={row.id}>
                <div className="ac-card-top">
                  <label className="ac-check flush" aria-label={`Select ${row.name}`}>
                    <input type="checkbox" checked={isSelected} onChange={() => toggleSelect(row.id)} />
                  </label>
                  <span className="ac-avatar">{initials(row)}</span>
                  <div className="ac-identity">
                    <strong>{row.name || "Customer"}</strong>
                    <span>{row.email || `Account ${row.id}`}</span>
                  </div>
                  <span className={`ac-pill tone-${meta.tone}`}>{meta.label}</span>
                </div>

                <div className="ac-badges">
                  <span className="ac-chip">ID {row.id}</span>
                  <span className="ac-chip">{row.package || "No active tier"}</span>
                  <span className={`ac-chip risk-${riskRank(row.riskTier) >= 3 ? "high" : riskRank(row.riskTier) >= 2 ? "watch" : "calm"}`}>Risk: {row.riskTier || "standard"}</span>
                  <span className={`ac-chip ${row.emailVerified ? "calm" : "watch"}`}><Mail size={12} /> {row.emailVerified ? "Verified" : "Unverified"}</span>
                  <span className={`ac-chip ${row.kyc ? "calm" : "watch"}`}>KYC {row.kyc ? "on" : "off"}</span>
                  <span className={`ac-chip ${row.twofa ? "calm" : "watch"}`}>2FA {row.twofa ? "on" : "off"}</span>
                </div>

                <div className="ac-metric-row">
                  <div><span>Qualifying USD</span><strong>${formatUsd(row.qualifyingDepositUsd)}</strong></div>
                  <div><span>Created</span><strong>{formatDate(row.createdAt)}</strong></div>
                </div>

                {Array.isArray(row.assignedTierDetails) && row.assignedTierDetails.length > 0 && (
                  <div className="ac-tier-block" role="group" aria-label="Automatic Trading tier assignments">
                    <div className="eyebrow">Automatic Trading tier assignments</div>
                    {row.assignedTierDetails.map((tier) => (
                      <div className="ac-tier-row" key={`${tier.packageId}:${tier.status}:${String(tier.startsAt)}`}>
                        <span>Package ID {tier.packageId}</span>
                        <span>{tier.packageName}</span>
                        <span>{tier.status}</span>
                        <span>Terms v{tier.termsVersion}</span>
                        <span>Qualifying USD snapshot: ${formatUsd(tier.qualifyingBalanceUsd)}</span>
                        <span>Expires {tier.expiresAt ? formatDate(tier.expiresAt) : "No expiry"}</span>
                      </div>
                    ))}
                  </div>
                )}

                {editing?.id === row.id ? (
                  <div className="ac-inline-card compact" aria-label={`Edit ${row.name}`}>
                    <label>Name<input value={editForm.name} onChange={(event) => setEditForm({ ...editForm, name: event.target.value })} /></label>
                    <label>Email<input type="email" value={editForm.email} onChange={(event) => setEditForm({ ...editForm, email: event.target.value })} /></label>
                    <div className="ac-inline-actions">
                      <button type="button" className="ac-button primary small" disabled={update.isPending} onClick={() => editing && update.mutate({ id: editing.id, name: editForm.name, email: editForm.email })}>Save</button>
                      <button type="button" className="ac-button ghost small" onClick={() => setEditing(null)}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <div className="ac-card-actions">
                    <button type="button" className="ac-button ghost small" onClick={() => openDrawer(row)}><UserRound size={13} /> View</button>
                    <button type="button" className="ac-button ghost small" onClick={() => beginEdit(row)}><Pencil size={13} /> Edit</button>
                    {status === "suspended"
                      ? <button type="button" className="ac-button ok small" disabled={controls.isPending} onClick={() => setStatus(row, "active")}><Check size={13} /> Reactivate</button>
                      : <button type="button" className="ac-button warn small" disabled={controls.isPending} onClick={() => setStatus(row, "suspended")}><Ban size={13} /> Suspend</button>}
                    {status === "restricted"
                      ? <button type="button" className="ac-button ok small" disabled={controls.isPending} onClick={() => setStatus(row, "active")}><Check size={13} /> Unrestrict</button>
                      : <button type="button" className="ac-button warn small" disabled={controls.isPending} onClick={() => setStatus(row, "restricted")}><ShieldAlert size={13} /> Restrict</button>}
                    <button type="button" className="ac-button danger small" onClick={() => requestDelete(row)}><Trash2 size={13} /> Delete</button>
                  </div>
                )}
              </article>
            );
          })}

          {!filtered.length && (
            <div className="ac-empty" role="status">
              <Users size={24} />
              <strong>{rows.length ? "No customers match these filters." : "No customer accounts found."}</strong>
              <span>{rows.length ? "Adjust the search or filters to widen the results." : "Use Add customer to create the first database-backed customer."}</span>
              {filtersActive && <button type="button" className="ac-button ghost small" onClick={clearFilters}>Clear filters</button>}
            </div>
          )}
        </section>
      )}

      {drawerCustomer && (
        <div className="ac-drawer" role="dialog" aria-modal="true" aria-label={`Customer profile ${drawerCustomer.name}`}>
          <button type="button" className="ac-drawer-backdrop" aria-label="Close customer profile" onClick={closeDrawer} />
          <aside className="ac-drawer-panel">
            <header className="ac-drawer-head">
              <span className="ac-avatar large">{initials(drawerCustomer)}</span>
              <div className="ac-identity">
                <strong>{drawerCustomer.name || "Customer"}</strong>
                <span>{drawerCustomer.email}</span>
                <span className={`ac-pill tone-${statusMeta(drawerCustomer.accountState || drawerCustomer.status).tone}`}>{statusMeta(drawerCustomer.accountState || drawerCustomer.status).label}</span>
              </div>
              <button type="button" className="ac-icon-button" aria-label="Close" onClick={closeDrawer}><X size={16} /></button>
            </header>

            <div className="ac-drawer-body">
              <section className="ac-drawer-section">
                <div className="eyebrow">Profile</div>
                <div className="ac-detail-grid">
                  <div><span>Account ID</span><strong>{drawerCustomer.id}</strong></div>
                  <div><span>Package</span><strong>{drawerCustomer.package || "No active tier"}</strong></div>
                  <div><span>Qualifying USD</span><strong>${formatUsd(drawerCustomer.qualifyingDepositUsd)}</strong></div>
                  <div><span>Created</span><strong>{formatDate(drawerCustomer.createdAt)}</strong></div>
                </div>
              </section>

              <section className="ac-drawer-section">
                <div className="eyebrow">Access &amp; verification</div>
                <div className="ac-toggle-grid">
                  <button type="button" className={`ac-toggle ${drawerCustomer.kyc ? "on" : ""}`} aria-pressed={drawerCustomer.kyc} disabled={controls.isPending} onClick={() => controls.mutate({ userId: drawerCustomer.id, kycRequired: !drawerCustomer.kyc }, { onSuccess: () => q.refetch() })}>KYC {drawerCustomer.kyc ? <ToggleRight size={20} /> : <ToggleLeft size={20} />}</button>
                  <button type="button" className={`ac-toggle ${drawerCustomer.twofa ? "on" : ""}`} aria-pressed={drawerCustomer.twofa} disabled={controls.isPending} onClick={() => controls.mutate({ userId: drawerCustomer.id, twoFactorRequired: !drawerCustomer.twofa }, { onSuccess: () => q.refetch() })}>2FA {drawerCustomer.twofa ? <ToggleRight size={20} /> : <ToggleLeft size={20} />}</button>
                  <button type="button" className={`ac-toggle ${drawerCustomer.emailVerified ? "on" : ""}`} aria-pressed={drawerCustomer.emailVerified} disabled={controls.isPending} onClick={() => controls.mutate({ userId: drawerCustomer.id, emailVerified: !drawerCustomer.emailVerified }, { onSuccess: () => q.refetch() })}>Email verified {drawerCustomer.emailVerified ? <ToggleRight size={20} /> : <ToggleLeft size={20} />}</button>
                  <span className="ac-toggle locked" title="Withdrawals are always available for every customer.">Withdrawals <ToggleRight size={20} /></span>
                </div>
              </section>

              <section className="ac-drawer-section">
                <div className="eyebrow">Risk tier</div>
                <div className="ac-risk-row">
                  {RISK_TIERS.map((tier) => (
                    <button key={tier} type="button" className={`ac-risk-button ${(drawerCustomer.riskTier || "standard") === tier ? "is-active" : ""}`} disabled={controls.isPending} onClick={() => setRiskTier(drawerCustomer, tier)}>{tier}</button>
                  ))}
                </div>
              </section>

              {Array.isArray(drawerCustomer.assignedTierDetails) && drawerCustomer.assignedTierDetails.length > 0 && (
                <section className="ac-drawer-section">
                  <div className="eyebrow">Automatic Trading tier assignments</div>
                  {drawerCustomer.assignedTierDetails.map((tier) => (
                    <div className="ac-tier-row" key={`drawer:${tier.packageId}:${String(tier.startsAt)}`}>
                      <span>Package ID {tier.packageId}</span>
                      <span>{tier.packageName}</span>
                      <span>{tier.status}</span>
                      <span>Terms v{tier.termsVersion}</span>
                      <span>Expires {tier.expiresAt ? formatDate(tier.expiresAt) : "No expiry"}</span>
                    </div>
                  ))}
                </section>
              )}

              <section className="ac-drawer-section">
                <div className="eyebrow">Customer company access</div>
                <p className="ac-hint">Leave blank for all currently approved countries. Otherwise enter exact country-folder labels separated by commas.</p>
                <input className="ac-input" aria-label="Allowed company countries" value={restrictionDraft} onChange={(event) => setRestrictionDraft(event.target.value)} placeholder="e.g. United States, United Kingdom" />
                <small className="ac-hint">Available folders: {Object.keys(companySummary.data?.countryCounts || {}).sort().join(", ") || "Loading…"}</small>
                <button type="button" className="ac-button ghost small" disabled={controls.isPending} onClick={saveRestrictions}><Save size={13} /> Save company restrictions</button>
              </section>

              <section className="ac-drawer-section">
                <div className="eyebrow">Internal admin note</div>
                <textarea className="ac-input ac-textarea" maxLength={2000} rows={4} value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="Visible to administrators only." />
                <button type="button" className="ac-button primary small" disabled={controls.isPending} onClick={saveNote}><Save size={13} /> Save note</button>
              </section>

              <section className="ac-drawer-section">
                <div className="eyebrow">Account lifecycle</div>
                <div className="ac-drawer-actions">
                  <button type="button" className={`ac-button ${(drawerCustomer.accountState || drawerCustomer.status) === "suspended" ? "ok" : "warn"} small`} disabled={controls.isPending} onClick={() => setStatus(drawerCustomer, (drawerCustomer.accountState || drawerCustomer.status) === "suspended" ? "active" : "suspended")}>
                    {(drawerCustomer.accountState || drawerCustomer.status) === "suspended" ? <><Check size={13} /> Reactivate</> : <><Ban size={13} /> Suspend</>}
                  </button>
                  <button type="button" className={`ac-button ${(drawerCustomer.accountState || drawerCustomer.status) === "restricted" ? "ok" : "warn"} small`} disabled={controls.isPending} onClick={() => setStatus(drawerCustomer, (drawerCustomer.accountState || drawerCustomer.status) === "restricted" ? "active" : "restricted")}>
                    {(drawerCustomer.accountState || drawerCustomer.status) === "restricted" ? <><Check size={13} /> Remove restriction</> : <><ShieldAlert size={13} /> Restrict</>}
                  </button>
                  <button type="button" className="ac-button ghost small" onClick={() => { beginEdit(drawerCustomer); closeDrawer(); }}><Pencil size={13} /> Edit profile</button>
                  <button type="button" className="ac-button danger small" onClick={() => requestDelete(drawerCustomer)}><Trash2 size={13} /> Delete</button>
                </div>
                <p className="ac-hint"><KeyRound size={12} /> Credit and debit wallets from their dedicated menus. Delete permanently erases the customer and all of their stored data.</p>
              </section>
            </div>
          </aside>
        </div>
      )}

      {confirmState && (
        <div className="ac-modal" role="dialog" aria-modal="true" aria-label={confirmState.title}>
          <button type="button" className="ac-modal-backdrop" aria-label="Cancel" onClick={() => setConfirmState(null)} />
          <div className={`ac-modal-panel tone-${confirmState.tone}`}>
            <span className="ac-modal-icon">{confirmState.tone === "danger" ? <Trash2 size={20} /> : <AlertTriangle size={20} />}</span>
            <h2>{confirmState.title}</h2>
            <p>{confirmState.body}</p>
            <div className="ac-modal-actions">
              <button type="button" className={`ac-button ${confirmState.tone === "danger" ? "danger" : "warn"}`} onClick={() => { confirmState.run(); setConfirmState(null); }}>{confirmState.confirmLabel}</button>
              <button type="button" className="ac-button ghost" onClick={() => setConfirmState(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      <div className="ac-footnote">
        <BellRing size={13} /> Every change updates the database immediately and is reflected on the next refresh. Suspended and restricted accounts cannot trade.
        <ChevronRight size={13} />
      </div>
    </div>
  );
}
