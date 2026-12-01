import { useEffect, useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";
import { getPageCount } from "../trading-catalogue-pagination";
import { encodeCompanyCatalogueSelection } from "@shared/company-catalogue-selection";
import { SectorArt } from "./SectorArt";

const PAGE_SIZE = 10;
type AdminCompanyStatus = "verified" | "unverified" | "disabled" | "archived";
type CatalogueBulkStatus = "verified" | "unverified" | "disabled" | "enabled" | "archived" | "restored";

export default function AdminCompanyCatalogue() {
  const [search, setSearch] = useState("");
  const [countryName, setCountryName] = useState("");
  const [page, setPage] = useState(0);
  const [viewAll, setViewAll] = useState(false);
  const [statusFilter, setStatusFilter] = useState<"all" | AdminCompanyStatus>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [pendingStatus, setPendingStatus] = useState<{ status: CatalogueBulkStatus; label: string; details: string } | null>(null);
  const [reasonInput, setReasonInput] = useState("");
  const summary = trpc.companyCatalogueReference.summary.useQuery();
  // Fetch the bounded, fixed catalogue once per filter so selection can span every
  // matching record without confusing "select all" with the current visible page.
  const records = trpc.companyCatalogueReference.search.useQuery({
    search: search.trim() || undefined,
    countryName: countryName || undefined,
    offset: 0,
    limit: 1811,
  });
  const adminState = trpc.companyCatalogueReference.adminState.useQuery();
  const utils = trpc.useUtils();
  const updateStatus = trpc.companyCatalogueReference.updateAdminState.useMutation({
    onSuccess: async () => {
      await utils.companyCatalogueReference.adminState.invalidate();
      setSelectedIds(new Set());
    },
  });

  const statuses = adminState.data?.statusById ?? {};
  const countries = useMemo(
    () => Object.keys(summary.data?.countryCounts ?? {}).sort((a, b) => a.localeCompare(b)),
    [summary.data?.countryCounts],
  );
  const filteredRecords = useMemo(() => (records.data ?? []).filter((company) => {
    const status = (statuses[company.id]?.status ?? "unverified") as AdminCompanyStatus;
    return statusFilter === "all" ? status !== "archived" : status === statusFilter;
  }), [records.data, statuses, statusFilter]);
  const pageCount = getPageCount(filteredRecords.length, PAGE_SIZE);
  const displayedRecords = viewAll ? filteredRecords : filteredRecords.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
  const firstRecord = filteredRecords.length === 0 ? 0 : viewAll ? 1 : page * PAGE_SIZE + 1;
  const lastRecord = viewAll ? filteredRecords.length : Math.min((page + 1) * PAGE_SIZE, filteredRecords.length);
  const selectedCount = selectedIds.size;
  const allMatchingSelected = filteredRecords.length > 0 && filteredRecords.every((company) => selectedIds.has(company.id));
  const allVisibleSelected = displayedRecords.length > 0 && displayedRecords.every((company) => selectedIds.has(company.id));

  useEffect(() => { setPage(0); setSelectedIds(new Set()); }, [search, countryName, statusFilter]);
  useEffect(() => { setPage(0); }, [viewAll]);
  useEffect(() => {
    if (page > 0 && page >= pageCount) setPage(Math.max(0, pageCount - 1));
  }, [page, pageCount]);

  const toggleCompany = (id: string, checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const selectVisible = () => setSelectedIds((current) => {
    const next = new Set(current);
    displayedRecords.forEach((company) => next.add(company.id));
    return next;
  });
  const selectAllMatches = () => setSelectedIds((current) => {
    const next = new Set(current);
    filteredRecords.forEach((company) => next.add(company.id));
    return next;
  });
  const clearSelection = () => setSelectedIds(new Set());

  const applyStatus = (status: CatalogueBulkStatus) => {
    if (!selectedIds.size || updateStatus.isPending) return;
    const label = status === "archived" ? "archive" : status === "restored" ? "restore" : status === "verified" ? "mark as admin-verified" : status === "disabled" ? "disable" : status === "enabled" ? "enable" : "mark as unverified";
    const details = status === "restored" ? " This clears only the archived status; verification and enablement are unchanged." : "";
    setReasonError(null);
    setReasonInput("");
    setPendingStatus({ status, label, details });
  };

  const confirmStatusAction = async () => {
    if (!pendingStatus || updateStatus.isPending) return;
    const { status } = pendingStatus;
    const ids = [...selectedIds];
    if (!ids.length) return;
    const reason = reasonInput.trim();
    if (reason.length < 8 || reason.length > 500) {
      setReasonError("A case-specific reason between 8 and 500 characters is required for every bulk Catalogue status action.");
      return;
    }
    setReasonError(null);
    try {
      await updateStatus.mutateAsync({ ...encodeCompanyCatalogueSelection(ids), status, reason });
      setPendingStatus(null);
      setReasonInput("");
    } catch (error) {
      setReasonError(error instanceof Error ? error.message : "The bulk Catalogue action failed. Please try again.");
    }
  };

  return <div className="arb-page portal-page admin-company-catalogue">
    <div className="portal-page-top">
      <div>
        <div className="eyebrow">Trade · Company reference catalogue</div>
        <h1>Company names shown</h1>
        <p>Manage the saved company/logo reference collection. Admin verification is an internal catalogue label that approves Verified companies for customer opportunity pop-up display; Unverified, Disabled and Archived companies are excluded. Enable/disable is separate from verification: only records that are both admin-verified and enabled can appear in customer Trade surfaces. This is display approval only, not stock-market listing or trade-execution verification.</p>
      </div>
      <button className="secondary-button" type="button" onClick={() => { void summary.refetch(); void records.refetch(); void adminState.refetch(); }} disabled={summary.isFetching || records.isFetching || adminState.isFetching}>Refresh catalogue</button>
    </div>

    <div className="admin-kpi-grid">
      <div><span>Saved company records</span><strong>{summary.data?.total?.toLocaleString() ?? "—"}</strong><b>Stable Logo ID catalogue</b></div>
      <div><span>Matching records</span><strong>{filteredRecords.length.toLocaleString()}</strong><b>Current search, country and status filters</b></div>
      <div><span>Admin marked verified</span><strong>{Object.values(statuses).filter((entry) => entry.status === "verified").length.toLocaleString()}</strong><b>Internal admin status only</b></div>
      <div><span>Selected companies</span><strong>{selectedCount.toLocaleString()}</strong><b>Ready for bulk action</b></div>
    </div>

    <section className="admin-table-card company-catalogue-panel">
      <div className="company-catalogue-filters">
        <label>Search company name, domain, ticker, exchange, or exact Logo ID
          <input type="search" aria-label="Search company name, domain, ticker, exchange, or exact Logo ID" value={search} maxLength={100} placeholder="Search name, domain, ticker, exchange, or exact Logo ID…" onChange={(event) => setSearch(event.target.value)} />
        </label>
        <label>Country folder
          <select value={countryName} onChange={(event) => setCountryName(event.target.value)}>
            <option value="">All country folders</option>
            {countries.map((country) => <option key={country} value={country}>{country}</option>)}
          </select>
        </label>
        <label>Catalogue status
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as "all" | AdminCompanyStatus)}>
            <option value="all">All non-archived companies</option>
            <option value="unverified">Unverified</option>
            <option value="verified">Admin marked verified</option>
            <option value="disabled">Disabled</option>
            <option value="archived">Archived / deleted</option>
          </select>
        </label>
      </div>

      <div className="company-catalogue-toolbar">
        <div className="company-catalogue-toolbar-group">
          <button className="secondary-button" type="button" onClick={() => setViewAll((current) => !current)}>{viewAll ? "Show 10 per page" : "View all companies"}</button>
          <button className="secondary-button" type="button" onClick={selectVisible} disabled={!displayedRecords.length || allVisibleSelected}>Select visible</button>
          <button className="secondary-button" type="button" onClick={selectAllMatches} disabled={!filteredRecords.length || allMatchingSelected}>Select all {filteredRecords.length.toLocaleString()} matches</button>
          <button className="secondary-button" type="button" onClick={clearSelection} disabled={!selectedCount}>Clear selection</button>
        </div>
        <strong>{selectedCount.toLocaleString()} selected</strong>
      </div>

      {records.isLoading || adminState.isLoading ? <div className="empty-state" role="status">Loading company catalogue…</div> : null}
      {(records.isError || adminState.isError) && <div className="admin-ops-empty error" role="alert">
        <strong>Company catalogue could not be loaded.</strong>
        <p>{records.error?.message ?? adminState.error?.message}</p>
        <button className="secondary-button" type="button" onClick={() => { void records.refetch(); void adminState.refetch(); }}>Retry loading</button>
      </div>}

      {!records.isLoading && !records.isError && filteredRecords.length === 0 && <div className="empty-state">No company records match these filters.</div>}

      <div className={`company-catalogue-list ${viewAll ? "is-view-all" : ""}`}>
        {displayedRecords.map((company) => {
          const logoId = company.id.replace(/^logo-brand-/, "");
          const status = (statuses[company.id]?.status ?? "unverified") as AdminCompanyStatus;
          const statusLabel = status === "verified" ? "Admin marked verified" : status === "archived" ? "Archived" : status === "disabled" ? "Disabled" : "Unverified";
          return <article className={`company-catalogue-row ${selectedIds.has(company.id) ? "is-selected" : ""}`} key={company.id}>
            <label className="company-catalogue-select" aria-label={`Select ${company.name}`}>
              <input type="checkbox" checked={selectedIds.has(company.id)} onChange={(event) => toggleCompany(company.id, event.target.checked)} />
            </label>
            <img src={company.logoUrl} alt={company.name + " logo"} loading="lazy" />
            <div className="company-catalogue-main">
              <div className="company-catalogue-title"><span className="sector-art-thumb sector-art-thumb--sm" aria-hidden="true"><SectorArt industry={`${company.tickerClassification || ""} ${company.name}`} seed={company.id} variant="square"/></span><strong>{company.name}</strong><span>Logo ID {logoId}</span></div>
              <div className="company-catalogue-meta">
                <span>Country folder: {company.countryName}</span>
                <span>Code: {company.ticker || "Not supplied"}</span>
                <span>Exchange: {company.exchangeCode || "Not supplied"}</span>
              </div>
              <div className="company-catalogue-meta">
                <span>Workbook status: {company.tickerResearchStatus}</span>
                <span>Classification: {company.tickerClassification}</span>
                {company.parentTicker && <span>Parent ticker: {company.parentTicker}</span>}
              </div>
              {company.whyNoRealTicker && <small className="company-catalogue-reason">{company.whyNoRealTicker}</small>}
            </div>
            <span className={`company-catalogue-status ${status}`}>{statusLabel}</span>
          </article>;
        })}
      </div>

      {!viewAll && filteredRecords.length > PAGE_SIZE && <div className="company-catalogue-pagination" aria-label="Company catalogue pagination">
        <span>Showing {firstRecord.toLocaleString()}–{lastRecord.toLocaleString()} of {filteredRecords.length.toLocaleString()} companies</span>
        <div>
          <button className="secondary-button" type="button" onClick={() => setPage((current) => Math.max(0, current - 1))} disabled={page === 0}>Previous</button>
          <span>Page {Math.min(page + 1, pageCount)} of {pageCount}</span>
          <button className="secondary-button" type="button" onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))} disabled={page + 1 >= pageCount}>Next</button>
        </div>
      </div>}

      <div className="company-catalogue-bulk-actions">
        <button className="primary-button" type="button" onClick={() => void applyStatus("verified")} disabled={!selectedCount || updateStatus.isPending}>Mark selected verified</button>
        <button className="secondary-button" type="button" onClick={() => void applyStatus("unverified")} disabled={!selectedCount || updateStatus.isPending}>Reject / mark unverified</button>
        <button className="secondary-button" type="button" onClick={() => void applyStatus("enabled")} disabled={!selectedCount || updateStatus.isPending}>Enable selected</button>
        <button className="secondary-button" type="button" onClick={() => void applyStatus("disabled")} disabled={!selectedCount || updateStatus.isPending}>Disable selected</button>
        {statusFilter === "archived"
          ? <button className="secondary-button" type="button" onClick={() => void applyStatus("restored")} disabled={!selectedCount || updateStatus.isPending}>Restore selected</button>
          : <button className="secondary-button danger-button" type="button" onClick={() => void applyStatus("archived")} disabled={!selectedCount || updateStatus.isPending}>Delete selected</button>}
      </div>
      {pendingStatus && <div className="company-catalogue-bulk-confirm" role="group" aria-label="Confirm bulk catalogue action">
        <p>You are about to {pendingStatus.label} {selectedCount.toLocaleString()} selected compan{selectedCount === 1 ? "y" : "ies"}.{pendingStatus.details} Continue?</p>
        <label>Case-specific reason (required, 8–500 characters)
          <input type="text" value={reasonInput} maxLength={500} aria-label="Case-specific reason for this bulk catalogue action" onChange={(event) => setReasonInput(event.target.value)} />
        </label>
        <div className="company-catalogue-bulk-actions">
          <button className="primary-button" type="button" onClick={() => { void confirmStatusAction(); }} disabled={updateStatus.isPending}>{updateStatus.isPending ? "Saving…" : "Confirm action"}</button>
          <button className="secondary-button" type="button" onClick={() => { setPendingStatus(null); setReasonInput(""); setReasonError(null); }} disabled={updateStatus.isPending}>Cancel</button>
        </div>
      </div>}
      {reasonError && <p className="admin-ops-empty error" role="alert">{reasonError}</p>}
      {updateStatus.isError && <p className="admin-ops-empty error" role="alert">{updateStatus.error.message}</p>}
      {updateStatus.isSuccess && <p className="company-catalogue-success" role="status">Catalogue changes saved.</p>}
    </section>
    <p className="company-catalogue-disclaimer">Delete moves records to Archived; it does not permanently remove the source catalogue. Archived records can be restored. Only Verified, enabled, non-archived records can appear in customer-facing company search and opportunity pop-ups. Admin verification is display approval only: all records remain reference-only and ineligible for verified securities/trade execution.</p>
  </div>;
}
