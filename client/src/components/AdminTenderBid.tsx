import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, AlertTriangle, Ban, CalendarClock, Check, Gavel, Globe2, History, Pencil, RefreshCw, RotateCcw, Search, ShieldCheck, Sparkles } from "lucide-react";
import { flagFor } from "@shared/country-options";
import { trpc } from "@/lib/trpc";
import "./admin-tender.css";

/**
 * Tender Bid — administrator console (Stage 5).
 *
 * Three surfaces over the same real, ingested tenders:
 *
 * - **Tender Bids** — the review queue. Apply the classified charge, decline a
 *   bid, or record an outcome; every action is audited server-side.
 * - **Tender corrections** — edit any tender field. Each change writes an
 *   append-only audit row, takes effect on the customer side immediately, and
 *   survives re-ingestion; a source-derived field can be reverted to the value
 *   the source last provided.
 * - **Sources health** — enable/disable each source and read its sync health and
 *   per-source tender count.
 *
 * No figure is computed here: the pages render only what the server returns.
 */

function newIdempotencyKey(): string {
  const uuid = typeof globalThis.crypto?.randomUUID === "function" ? globalThis.crypto.randomUUID() : "";
  return uuid || `tender-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function usd(minor: number | null | undefined): string {
  if (minor == null) return "Not valued";
  return `$${(Number(minor) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function dateText(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

/** ISO instant → the value a `datetime-local` input expects (local wall clock). */
function toLocalDateTime(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

/** A `datetime-local` value → an ISO instant, or "" when blank. */
function fromLocalDateTime(value: string): string {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

/**
 * Closing-range segments for the corrections catalogue, mirroring the customer
 * desk. Each is a fixed window measured from "now" so selecting one narrows the
 * table to every tender whose bidding window ends within that horizon.
 */
const HOUR_MS = 60 * 60 * 1000;
const ADMIN_CLOSING_WINDOWS = { hours24: 24 * HOUR_MS, days7: 7 * 24 * HOUR_MS, days30: 30 * 24 * HOUR_MS } as const;
type TenderRange = "all" | "open" | "closing24h" | "closing7d" | "closing1m";

/** True when the tender's bidding window ends in the future, within `windowMs`. */
function closesWithin(bidCloseAt: string | null | undefined, windowMs: number, nowMs: number): boolean {
  if (!bidCloseAt) return false;
  const closeMs = Date.parse(bidCloseAt);
  return Number.isFinite(closeMs) && closeMs > nowMs && closeMs - nowMs <= windowMs;
}

type TenderBidDocument = {
  id: number;
  documentType: string;
  documentLabel: string;
  fileName: string;
  sizeBytes: number;
  storageUrl: string;
  uploadedAt: string;
};

type TenderBidRow = {
  id: number;
  tenderId: number;
  status: string;
  qualificationAmountUsdMinor: number;
  chargeAmountUsdMinor: number | null;
  chargeLedgerId: number | null;
  createdAt: string;
  tenderTitle: string;
  tenderCountry: string;
  tenderSourceUrl: string;
  customerName: string | null;
  customerEmail: string | null;
  balanceAtBidUsdMinor: number | null;
  documents: TenderBidDocument[];
};

/** Human-readable file size for an attached bid document. */
function fileSize(bytes: number | null | undefined): string {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return "—";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024).toLocaleString()} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

const BID_STATUS_LABELS: Record<string, string> = {
  placed: "Placed",
  charge_pending: "Charge pending",
  charged: "Charged",
  won: "Won",
  lost: "Lost",
  cancelled: "Cancelled",
};

function BidStatusChip({ status }: { status: string }) {
  return <span className={`tb-admin-chip tb-admin-chip-${status}`}>{BID_STATUS_LABELS[status] ?? status}</span>;
}

/** The administrator Tender Bids review queue. */
export function AdminTenderBids() {
  const utils = trpc.useUtils();
  const query = trpc.adminOperations.tenderBids.list.useQuery(undefined, { refetchOnWindowFocus: true });
  const [reasons, setReasons] = useState<Record<number, string>>({});
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<"success" | "error">("success");
  // Guards a single in-flight administrator action so a double-click cannot post twice.
  const actionLock = useRef(false);

  const announce = (kind: "success" | "error", text: string) => {
    setMessageKind(kind);
    setMessage(text);
  };

  const refresh = () => void utils.adminOperations.tenderBids.list.invalidate();
  const onDone = (text: string) => () => {
    actionLock.current = false;
    announce("success", text);
    refresh();
  };
  const onFail = (error: { message: string }) => {
    actionLock.current = false;
    announce("error", error.message);
  };

  const charge = trpc.adminOperations.tenderBids.applyCharge.useMutation({
    onSuccess: onDone("Charge applied through the classified manual-adjustment ledger."),
    onError: onFail,
  });
  const decline = trpc.adminOperations.tenderBids.decline.useMutation({
    onSuccess: onDone("Bid declined. No funds moved."),
    onError: onFail,
  });
  const outcome = trpc.adminOperations.tenderBids.recordOutcome.useMutation({
    onSuccess: onDone("Outcome recorded."),
    onError: onFail,
  });

  const rows = useMemo(() => (query.data?.bids ?? []) as TenderBidRow[], [query.data]);
  const busy = charge.isPending || decline.isPending || outcome.isPending;

  const reasonFor = (bid: TenderBidRow) => reasons[bid.id] ?? "";
  const requireReason = (bid: TenderBidRow): string | null => {
    const reason = reasonFor(bid).trim();
    if (reason.length < 3) {
      announce("error", `Enter an administrator reason of at least 3 characters for bid #${bid.id}.`);
      return null;
    }
    return reason;
  };

  const applyCharge = (bid: TenderBidRow) => {
    if (actionLock.current) return;
    const reason = requireReason(bid);
    if (!reason) return;
    if (!window.confirm(`Apply the ${usd(bid.qualificationAmountUsdMinor)} charge to ${bid.customerName || bid.customerEmail || `customer ${bid.id}`}? This posts a classified ledger debit.`)) return;
    actionLock.current = true;
    charge.mutate({ bidId: bid.id, idempotencyKey: newIdempotencyKey(), reason });
  };
  const declineBid = (bid: TenderBidRow) => {
    if (actionLock.current) return;
    const reason = requireReason(bid);
    if (!reason) return;
    if (!window.confirm(`Decline bid #${bid.id}? No funds will move.`)) return;
    actionLock.current = true;
    decline.mutate({ bidId: bid.id, reason });
  };
  const recordOutcome = (bid: TenderBidRow, result: "won" | "lost") => {
    if (actionLock.current) return;
    const reason = requireReason(bid);
    if (!reason) return;
    actionLock.current = true;
    outcome.mutate({ bidId: bid.id, outcome: result, reason });
  };

  return (
    <div className="arb-page portal-page admin-tender-page">
      <header className="portal-page-top">
        <div>
          <div className="eyebrow">Tender Bid · Administrator review</div>
          <h1>Tender Bids</h1>
          <p>Every customer bid on a real, ingested tender with the balance they held at bid time. Apply the configured qualification charge through the classified manual-adjustment ledger, decline the bid (no funds move), or record the administration outcome. Every action is audited.</p>
        </div>
        <button className="secondary-button" type="button" onClick={() => void query.refetch()} disabled={query.isFetching} aria-busy={query.isFetching}>
          {query.isFetching ? <span className="tb-admin-spinner" aria-hidden="true" /> : <RefreshCw size={14} />} Refresh
        </button>
      </header>

      {message && <div className={messageKind === "error" ? "test-notice error" : "test-notice"} role={messageKind === "error" ? "alert" : "status"}>{messageKind === "error" ? <AlertTriangle size={14} /> : <Check size={14} />}<span>{message}</span></div>}

      <section className="settings-card" aria-label="Tender bids queue">
        <div className="api-access-section-heading"><h2>Bid queue</h2><span className="admin-live-chip"><Gavel size={13} /> {rows.length} {rows.length === 1 ? "bid" : "bids"}</span></div>
        {query.isLoading && <div role="status">Loading tender bids…</div>}
        {query.isError && <div className="admin-ops-empty error" role="alert">Tender bids could not be read. {query.error.message}</div>}
        {query.data && rows.length === 0 && <div className="empty-records">No tender bids have been placed yet.</div>}
        {rows.length > 0 && (
          <div className="admin-ops-table-wrap" role="region" tabIndex={0} aria-label="Tender bids">
            <table className="admin-ops-table">
              <thead>
                <tr><th>Customer</th><th>Tender</th><th>Qualification</th><th>Balance at bid</th><th>Status</th><th>Placed</th><th>Documents</th><th>Administrator action</th></tr>
              </thead>
              <tbody>
                {rows.map((bid) => {
                  const canChargeOrDecline = bid.status === "placed" || bid.status === "charge_pending";
                  const canOutcome = bid.status === "charged";
                  return (
                    <tr key={bid.id} className={`tb-admin-row tb-admin-row-bid-${bid.status}`}>
                      <td>
                        <strong>{bid.customerName || bid.customerEmail || `Customer ${bid.id}`}</strong>
                        <small>{bid.customerEmail || "no email on file"}</small>
                      </td>
                      <td>
                        <strong>{bid.tenderTitle}</strong>
                        <small><span className="tb-admin-flag" aria-hidden="true">{flagFor(bid.tenderCountry)}</span>{bid.tenderCountry || "—"} · <a href={bid.tenderSourceUrl} target="_blank" rel="noreferrer">source</a></small>
                      </td>
                      <td>{usd(bid.qualificationAmountUsdMinor)}{bid.chargeLedgerId ? <small>ledger #{bid.chargeLedgerId}</small> : null}</td>
                      <td>{usd(bid.balanceAtBidUsdMinor)}</td>
                      <td><BidStatusChip status={bid.status} /></td>
                      <td>{dateText(bid.createdAt)}</td>
                      <td>
                        {bid.documents.length === 0
                          ? <span className="tb-admin-doc-none">No documents</span>
                          : (
                            <ul className="tb-admin-doc-list">
                              {bid.documents.map((document) => (
                                <li key={document.id}>
                                  <span className="tb-admin-doc-type">{document.documentLabel}</span>
                                  <a className="tb-admin-doc-link" href={document.storageUrl} target="_blank" rel="noreferrer" download={document.fileName} title={`Download ${document.fileName} (${fileSize(document.sizeBytes)})`}>
                                    {document.fileName}
                                  </a>
                                  <small>{fileSize(document.sizeBytes)} · {dateText(document.uploadedAt)}</small>
                                </li>
                              ))}
                            </ul>
                          )}
                      </td>
                      <td>
                        <div className="tb-admin-actions">
                          <label>
                            <span className="sr-only">Administrator reason for bid {bid.id}</span>
                            <input
                              type="text"
                              value={reasonFor(bid)}
                              maxLength={500}
                              placeholder="Administrator reason (audited)"
                              onChange={(event) => setReasons((current) => ({ ...current, [bid.id]: event.target.value }))}
                            />
                          </label>
                          <div className="tb-admin-action-buttons">
                            <button className="primary-button" type="button" disabled={busy || !canChargeOrDecline} aria-busy={charge.isPending} onClick={() => applyCharge(bid)}>{charge.isPending && <span className="tb-admin-spinner" aria-hidden="true" />}Apply charge</button>
                            <button className="secondary-button" type="button" disabled={busy || !canChargeOrDecline} aria-busy={decline.isPending} onClick={() => declineBid(bid)}>{decline.isPending && <span className="tb-admin-spinner" aria-hidden="true" />}Decline</button>
                            <button className="secondary-button" type="button" disabled={busy || !canOutcome} aria-busy={outcome.isPending} onClick={() => recordOutcome(bid, "won")}>{outcome.isPending && <span className="tb-admin-spinner" aria-hidden="true" />}Record won</button>
                            <button className="secondary-button" type="button" disabled={busy || !canOutcome} aria-busy={outcome.isPending} onClick={() => recordOutcome(bid, "lost")}>{outcome.isPending && <span className="tb-admin-spinner" aria-hidden="true" />}Record lost</button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="admin-ops-note" role="note"><ShieldCheck size={14} /> The charge equals the configured qualification amount and posts a classified, reversible internal-ledger debit. Reversals are compensating entries; historical entries are never edited.</p>
      </section>
    </div>
  );
}

type CorrectionField = {
  field: string;
  label: string;
  kind: string;
  required: boolean;
  sourceDerived: boolean;
  maxLength?: number;
  options?: readonly string[];
  hint: string;
};

type CorrectionSummary = {
  id: number;
  title: string;
  countryCode: string;
  sourceLabel: string | null;
  sourceKind: string | null;
  status: string;
  storedStatus: string;
  contractAmountUsdMinor: number | null;
  qualificationAmountUsdMinor: number | null;
  bidCloseAt: string | null;
  lastSyncedAt: string | null;
  overrideCount: number;
};

type CorrectionDetail = CorrectionSummary & {
  buyer: string | null;
  buyerType: string | null;
  industry: string | null;
  tenderType: string | null;
  procedure: string | null;
  contractAmountMinor: number | null;
  contractCurrency: string | null;
  qualificationPctBps: number | null;
  qualificationOverridden: boolean;
  bidOpenAt: string | null;
  payoutAt: string | null;
  publishedAt: string | null;
  summary: string | null;
  descriptionText: string | null;
  sourceUrl: string;
  externalId: string;
  overrides: Record<string, unknown>;
  history: Array<{ id: number; field: string; oldValue: string | null; newValue: string | null; note: string | null; adminUserId: number; createdAt: string }>;
};

/** Build the editable string drafts for each field from a loaded detail record. */
function buildDrafts(detail: CorrectionDetail, fields: readonly CorrectionField[]): Record<string, string> {
  const source = detail as unknown as Record<string, unknown>;
  const drafts: Record<string, string> = {};
  for (const field of fields) {
    const value = source[field.field];
    if (field.kind === "datetime") drafts[field.field] = toLocalDateTime(value as string | null);
    else drafts[field.field] = value === null || value === undefined ? "" : String(value);
  }
  return drafts;
}

/** The administrator Tender corrections menu: edit any field, with history and revert. */
export function AdminTenderCorrections() {
  const utils = trpc.useUtils();
  const fieldsQuery = trpc.adminOperations.tenderCorrections.fields.useQuery();
  const sourcesQuery = trpc.adminOperations.tenderSources.list.useQuery();
  const [term, setTerm] = useState("");
  const [sourceId, setSourceId] = useState(0);
  const [countryCode, setCountryCode] = useState("");
  // The closing-range segment chosen above the table, mirroring the customer desk.
  const [rangeFilter, setRangeFilter] = useState<TenderRange>("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<"success" | "error">("success");
  // Guards a single in-flight correction so a double-click cannot post twice.
  const actionLock = useRef(false);
  const detailRef = useRef<HTMLElement | null>(null);

  const listQuery = trpc.adminOperations.tenderCorrections.list.useQuery({
    query: term.trim() || undefined,
    sourceId: sourceId > 0 ? sourceId : undefined,
    countryCode: countryCode.trim() || undefined,
  });
  // Instant head: the newest tenders, painted the moment the menu opens while a
  // filtered list is still being read. Only used with no filter set, so the rows
  // always match what the filtered list would show.
  const headQuery = trpc.adminOperations.tenderCorrections.listHead.useQuery();
  const detailQuery = trpc.adminOperations.tenderCorrections.detail.useQuery(
    { tenderId: selectedId ?? 0 },
    { enabled: Boolean(selectedId) },
  );

  const fields = useMemo(() => (fieldsQuery.data ?? []) as CorrectionField[], [fieldsQuery.data]);
  const noFilters = !term.trim() && sourceId <= 0 && !countryCode.trim();
  // Prefer the filtered list; fall back to the instant head until it arrives.
  const rows = useMemo(
    () => (listQuery.data?.tenders ?? (noFilters ? headQuery.data?.tenders : undefined) ?? []) as CorrectionSummary[],
    [listQuery.data, headQuery.data, noFilters],
  );

  // The closing-range segments mirror the customer desk: each carries the count
  // it would show, and the table renders the currently selected range. Counts are
  // taken from the rows the current search/source/country filters already loaded.
  const rangeSegments = useMemo(() => {
    const nowMs = Date.now();
    const isOpen = (row: CorrectionSummary) => row.status === "open" || row.status === "closing";
    return [
      { key: "all" as const, label: "All tenders", count: rows.length },
      { key: "open" as const, label: "Open for bidding", count: rows.filter(isOpen).length },
      { key: "closing24h" as const, label: "Closing within 24 hours", count: rows.filter((row) => closesWithin(row.bidCloseAt, ADMIN_CLOSING_WINDOWS.hours24, nowMs)).length },
      { key: "closing7d" as const, label: "Closing within 7 days", count: rows.filter((row) => closesWithin(row.bidCloseAt, ADMIN_CLOSING_WINDOWS.days7, nowMs)).length },
      { key: "closing1m" as const, label: "Closing within 1 month", count: rows.filter((row) => closesWithin(row.bidCloseAt, ADMIN_CLOSING_WINDOWS.days30, nowMs)).length },
    ];
  }, [rows]);

  const visibleRows = useMemo(() => {
    const nowMs = Date.now();
    return rows.filter((row) => {
      if (rangeFilter === "open") return row.status === "open" || row.status === "closing";
      if (rangeFilter === "closing24h") return closesWithin(row.bidCloseAt, ADMIN_CLOSING_WINDOWS.hours24, nowMs);
      if (rangeFilter === "closing7d") return closesWithin(row.bidCloseAt, ADMIN_CLOSING_WINDOWS.days7, nowMs);
      if (rangeFilter === "closing1m") return closesWithin(row.bidCloseAt, ADMIN_CLOSING_WINDOWS.days30, nowMs);
      return true;
    });
  }, [rows, rangeFilter]);
  const detail = detailQuery.data as CorrectionDetail | null | undefined;

  useEffect(() => {
    if (!detail || !fields.length) return;
    setDrafts(buildDrafts(detail, fields));
  }, [detail, fields]);

  useEffect(() => {
    if (!selectedId || !detail || detail.id !== selectedId) return;
    detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [selectedId, detail?.id]);

  const announce = (kind: "success" | "error", text: string) => {
    setMessageKind(kind);
    setMessage(text);
  };
  const refreshAll = () => void utils.adminOperations.tenderCorrections.list.invalidate();
  const onSaved = () => {
    actionLock.current = false;
    announce("success", "Correction saved and audited. It is live on the customer desk and will survive re-ingestion.");
    refreshAll();
    void detailQuery.refetch();
  };
  const onFail = (error: { message: string }) => {
    actionLock.current = false;
    announce("error", error.message);
  };

  const correct = trpc.adminOperations.tenderCorrections.correct.useMutation({ onSuccess: onSaved, onError: onFail });
  const revert = trpc.adminOperations.tenderCorrections.revert.useMutation({
    onSuccess: () => {
      actionLock.current = false;
      announce("success", "Field reverted to the source value.");
      refreshAll();
      void detailQuery.refetch();
    },
    onError: onFail,
  });
  const busy = correct.isPending || revert.isPending;

  const saveField = (field: CorrectionField) => {
    if (!detail || actionLock.current) return;
    const trimmed = note.trim();
    if (trimmed.length < 3) {
      announce("error", "Add a note of at least 3 characters describing the change (it is stored in the audit trail).");
      return;
    }
    const raw = drafts[field.field] ?? "";
    const value = field.kind === "datetime" ? fromLocalDateTime(raw) : raw;
    actionLock.current = true;
    correct.mutate({ tenderId: detail.id, field: field.field, value, note: trimmed });
  };

  const revertField = (field: CorrectionField) => {
    if (!detail || actionLock.current) return;
    const trimmed = note.trim();
    if (trimmed.length < 3) {
      announce("error", "Add a note of at least 3 characters describing the revert.");
      return;
    }
    if (!window.confirm(`Revert “${field.label}” to the source value? The next ingestion cycle will resume writing this field.`)) return;
    actionLock.current = true;
    revert.mutate({ tenderId: detail.id, field: field.field, note: trimmed });
  };

  const isOverridden = (field: string) => Boolean(detail && Object.prototype.hasOwnProperty.call(detail.overrides, field));

  const renderInput = (field: CorrectionField) => {
    const value = drafts[field.field] ?? "";
    const onChange = (next: string) => setDrafts((current) => ({ ...current, [field.field]: next }));
    if (field.kind === "enum") {
      return (
        <select value={value} onChange={(event) => onChange(event.target.value)}>
          {!field.required && <option value="">— none —</option>}
          {(field.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      );
    }
    if (field.kind === "textarea") {
      return <textarea value={value} maxLength={field.maxLength} onChange={(event) => onChange(event.target.value)} rows={4} />;
    }
    if (field.kind === "datetime") {
      return <input type="datetime-local" value={value} onChange={(event) => onChange(event.target.value)} />;
    }
    if (field.kind === "integer") {
      return <input type="number" step="1" value={value} onChange={(event) => onChange(event.target.value)} />;
    }
    return <input type="text" value={value} maxLength={field.maxLength} onChange={(event) => onChange(event.target.value)} />;
  };

  return (
    <div className="arb-page portal-page admin-tender-page">
      <header className="portal-page-top">
        <div>
          <div className="eyebrow">Tender Bid · Corrections</div>
          <h1>Tender Corrections</h1>
          <p>Edit any field on a real ingested tender. Each change writes an audit row (old → new, administrator, note) and is live on the customer desk immediately. An administrator override survives re-ingestion; a source-derived field can be reverted to the value the source last provided.</p>
        </div>
        <button className="secondary-button" type="button" onClick={() => { void listQuery.refetch(); void headQuery.refetch(); }} disabled={listQuery.isFetching} aria-busy={listQuery.isFetching}>
          {listQuery.isFetching ? <span className="tb-admin-spinner" aria-hidden="true" /> : <RefreshCw size={14} />} Refresh
        </button>
      </header>

      {message && <div className={messageKind === "error" ? "test-notice error" : "test-notice"} role={messageKind === "error" ? "alert" : "status"}>{messageKind === "error" ? <AlertTriangle size={14} /> : <Check size={14} />}<span>{message}</span></div>}

      <section className="settings-card" aria-label="Find a tender">
        <div className="api-access-section-heading">
          <h2>Find a tender</h2>
          <span className="admin-live-chip"><Search size={13} /> {rangeFilter === "all" ? `${rows.length} ${rows.length === 1 ? "tender" : "tenders"}` : `${visibleRows.length} of ${rows.length} tenders`}</span>
        </div>
        <div className="form-two">
          <label><span>Search title, buyer or external id</span><input type="search" value={term} maxLength={160} placeholder="e.g. hospital, Ministry, 2024-…" onChange={(event) => setTerm(event.target.value)} /></label>
          <label><span>Source</span>
            <select value={sourceId} onChange={(event) => setSourceId(Number(event.target.value))}>
              <option value={0}>All sources</option>
              {((sourcesQuery.data?.sources ?? []) as Array<{ id: number; label: string }>).map((source) => (
                <option key={source.id} value={source.id}>{source.label}</option>
              ))}
            </select>
          </label>
        </div>
        <label><span>Country code</span><input type="text" value={countryCode} maxLength={8} placeholder="e.g. GB" onChange={(event) => setCountryCode(event.target.value)} /></label>

        <div className="tb-admin-segments" role="group" aria-label="Tender closing ranges">
          {rangeSegments.map((segment) => (
            <button
              key={segment.key}
              type="button"
              className={`tb-admin-segment${rangeFilter === segment.key ? " is-selected" : ""}`}
              aria-pressed={rangeFilter === segment.key}
              onClick={() => setRangeFilter(segment.key)}
            >
              {segment.label}<span className="tb-admin-segment-count">{segment.count}</span>
            </button>
          ))}
        </div>

        {listQuery.isLoading && !rows.length && <div role="status">Loading tenders…</div>}
        {listQuery.isError && <div className="admin-ops-empty error" role="alert">Tenders could not be read. {listQuery.error.message}</div>}
        {listQuery.data && rows.length === 0 && <div className="empty-records">No ingested tender matches these filters.</div>}
        {listQuery.data && rows.length > 0 && visibleRows.length === 0 && <div className="empty-records">No tender in this range. Select another closing range or reset the filters.</div>}
        {visibleRows.length > 0 && (
          <div className="admin-ops-table-wrap" role="region" tabIndex={0} aria-label="Tenders">
            <table className="admin-ops-table">
              <thead><tr><th>Title</th><th>Country</th><th>Source</th><th>Status</th><th>USD value</th><th>Qualification</th><th>Overrides</th><th>Last synced</th><th aria-label="Select" /></tr></thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.id} className={`tb-admin-row tb-admin-row-tender-${row.status}${row.id === selectedId ? " is-selected" : ""}`}>
                    <td>
                      <strong>{row.title}</strong>
                      <div className="tb-admin-row-edit">
                        <button className="primary-button" type="button" onClick={() => setSelectedId(row.id)} aria-label={`Edit tender: ${row.title}`}>
                          <Pencil size={14} /> Edit tender
                        </button>
                      </div>
                    </td>
                    <td><span className="tb-admin-flag" aria-hidden="true">{flagFor(row.countryCode)}</span>{row.countryCode || "—"}</td>
                    <td>{row.sourceLabel ?? "—"}<small>{row.sourceKind ?? ""}</small></td>
                    <td><span className={`tb-admin-tender-chip tb-admin-tender-${row.status}`}>{row.status}</span></td>
                    <td>{usd(row.contractAmountUsdMinor)}</td>
                    <td>{usd(row.qualificationAmountUsdMinor)}</td>
                    <td>{row.overrideCount > 0 ? <span className="tb-admin-override-badge">{row.overrideCount}</span> : "—"}</td>
                    <td>{dateText(row.lastSyncedAt)}</td>
                    <td><button className="secondary-button" type="button" onClick={() => setSelectedId(row.id)}>Edit</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedId && (
        <section className="settings-card tb-admin-detail" aria-label="Edit tender" ref={detailRef}>
          {detailQuery.isLoading && <div role="status">Loading tender…</div>}
          {detailQuery.isError && <div className="admin-ops-empty error" role="alert">The tender could not be read. {detailQuery.error.message}</div>}
          {detail && (
            <>
              <div className="api-access-section-heading">
                <div>
                  <h2>Edit Tender</h2>
                  <span className="tb-admin-edit-title">{detail.title}</span>
                </div>
                <button className="secondary-button" type="button" onClick={() => setSelectedId(null)}>Close</button>
              </div>
              <p><span className="tb-admin-meta"><span className="tb-admin-flag" aria-hidden="true">{flagFor(detail.countryCode)}</span>{detail.countryCode || "—"} · {detail.sourceLabel ?? "—"} · {detail.externalId}</span> {detail.sourceUrl && <a href={detail.sourceUrl} target="_blank" rel="noreferrer">source</a>}</p>
              {detail.qualificationOverridden && <p className="tb-admin-note"><AlertTriangle size={14} /> The qualification amount is overridden, so it is not changed by ingestion.</p>}

              <label className="tb-admin-note-field"><span>Audit note (required for each change)</span><textarea value={note} maxLength={500} rows={2} placeholder="Why is this being changed?" onChange={(event) => setNote(event.target.value)} /></label>

              <div className="tb-admin-fields">
                {fields.map((field) => (
                  <div className="tb-admin-field" key={field.field}>
                    <div className="tb-admin-field-head">
                      <span>{field.label}</span>
                      {isOverridden(field.field) && <span className="tb-admin-override-badge" title="Overridden by an administrator">Overridden</span>}
                    </div>
                    <div className="tb-admin-field-row">
                      {renderInput(field)}
                      <button className="primary-button" type="button" disabled={busy} aria-busy={correct.isPending} onClick={() => saveField(field)}>{correct.isPending && <span className="tb-admin-spinner" aria-hidden="true" />}Save</button>
                      {field.sourceDerived && isOverridden(field.field) && (
                        <button className="secondary-button" type="button" disabled={busy} aria-busy={revert.isPending} onClick={() => revertField(field)}>{revert.isPending ? <span className="tb-admin-spinner" aria-hidden="true" /> : <RotateCcw size={14} />} Revert</button>
                      )}
                    </div>
                    <small>{field.hint}</small>
                  </div>
                ))}
              </div>

              <div className="tb-admin-history">
                <div className="api-access-section-heading"><h3><History size={15} /> Correction history</h3></div>
                {detail.history.length === 0 && <div className="empty-records">No corrections recorded for this tender.</div>}
                {detail.history.length > 0 && (
                  <div className="admin-ops-table-wrap" role="region" tabIndex={0} aria-label="Correction history">
                    <table className="admin-ops-table">
                      <thead><tr><th>When</th><th>Field</th><th>Old</th><th>New</th><th>Note</th><th>Administrator</th></tr></thead>
                      <tbody>
                        {detail.history.map((entry) => (
                          <tr key={entry.id}>
                            <td>{dateText(entry.createdAt)}</td>
                            <td>{entry.field}</td>
                            <td><code>{entry.oldValue ?? "—"}</code></td>
                            <td><code>{entry.newValue ?? "—"}</code></td>
                            <td>{entry.note ?? "—"}</td>
                            <td>{entry.adminUserId}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      )}
    </div>
  );
}

type SourceRow = {
  id: number;
  key: string;
  label: string;
  countryCode: string;
  kind: string;
  adapter: string;
  enabled: boolean;
  expectedIntervalMs: number;
  lastSyncAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  tenderCount: number;
};

/** The administrator Sources health console. */
export function AdminTenderSources() {
  const utils = trpc.useUtils();
  const query = trpc.adminOperations.tenderSources.list.useQuery(undefined, { refetchOnWindowFocus: true });
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<"success" | "error">("success");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  // Guards a single in-flight source toggle so a double-click cannot post twice.
  const actionLock = useRef(false);

  const toggle = trpc.adminOperations.tenderSources.setEnabled.useMutation({
    onSuccess: () => {
      actionLock.current = false;
      setMessageKind("success");
      setMessage("Source updated and audited.");
      void utils.adminOperations.tenderSources.list.invalidate();
    },
    onError: (error) => {
      actionLock.current = false;
      setMessageKind("error");
      setMessage(error.message);
    },
  });

  // Bulk enable/disable: one audited action covers every selected source.
  const toggleBulk = trpc.adminOperations.tenderSources.setEnabledBulk.useMutation({
    onSuccess: (result, variables) => {
      setSelected(new Set());
      setMessageKind("success");
      setMessage(`${result.updatedCount} source${result.updatedCount === 1 ? "" : "s"} ${variables.enabled ? "enabled" : "disabled"} and audited${result.skipped.length ? `; ${result.skipped.length} no longer exist` : ""}.`);
      void utils.adminOperations.tenderSources.list.invalidate();
    },
    onError: (error) => {
      setMessageKind("error");
      setMessage(error.message);
    },
  });

  // "Fetch now" runs one audited ingestion cycle immediately instead of waiting
  // for the weekly run; the server still bounds the cycle.
  const fetchNow = trpc.adminOperations.tenderSources.fetchNow.useMutation({
    onSuccess: (result) => {
      setMessageKind("success");
      setMessage(`Fetch now complete: ${result.sourcesProcessed} source(s) processed, ${result.tendersUpserted} tender(s) saved${result.sourcesFailed ? `, ${result.sourcesFailed} failed` : ""}.`);
      void utils.adminOperations.tenderSources.list.invalidate();
    },
    onError: (error) => {
      setMessageKind("error");
      setMessage(error.message);
    },
  });

  const rows = useMemo(() => (query.data?.sources ?? []) as SourceRow[], [query.data]);
  const enabledCount = rows.filter((row) => row.enabled).length;
  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.id));

  const toggleSelect = (id: number) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleSelectAll = () => setSelected((current) => (rows.length > 0 && rows.every((row) => current.has(row.id)) ? new Set() : new Set(rows.map((row) => row.id))));

  const setEnabled = (row: SourceRow, enabled: boolean) => {
    if (actionLock.current) return;
    const verb = enabled ? "Enable" : "Disable";
    const reason = window.prompt(`${verb} “${row.label}”? Enter the administrator reason (3–500 characters).`, "");
    if (reason === null) return;
    if (reason.trim().length < 3) {
      setMessageKind("error");
      setMessage("Enter an administrator reason of at least 3 characters.");
      return;
    }
    actionLock.current = true;
    toggle.mutate({ sourceId: row.id, enabled, reason: reason.trim() });
  };

  const setEnabledBulk = (enabled: boolean) => {
    if (toggleBulk.isPending) return;
    const count = selected.size;
    const verb = enabled ? "Enable" : "Disable";
    const reason = window.prompt(`${verb} ${count} selected source${count === 1 ? "" : "s"}? Enter the administrator reason (3–500 characters).`, "");
    if (reason === null) return;
    if (reason.trim().length < 3) {
      setMessageKind("error");
      setMessage("Enter an administrator reason of at least 3 characters.");
      return;
    }
    toggleBulk.mutate({ sourceIds: Array.from(selected), enabled, reason: reason.trim() });
  };

  const runFetchNow = () => {
    if (fetchNow.isPending) return;
    const reason = window.prompt("Fetch all enabled tender sources now? The weekly fetch still runs on its own. Enter the administrator reason (3–500 characters).", "");
    if (reason === null) return;
    if (reason.trim().length < 3) {
      setMessageKind("error");
      setMessage("Enter an administrator reason of at least 3 characters.");
      return;
    }
    fetchNow.mutate({ reason: reason.trim() });
  };

  return (
    <div className="arb-page portal-page admin-tender-page">
      <header className="portal-page-top">
        <div>
          <div className="eyebrow">Tender Bid · Ingestion health</div>
          <h1>Tender Sources</h1>
          <p>Each configured country and supranational source with its sync health and per-source tender count. A source is polled once a week while it is enabled; disabling stops future polling and leaves stored tenders in place. Enable, disable and fetch-now actions are audited.</p>
        </div>
        <div className="tb-admin-action-buttons">
          <button className="secondary-button" type="button" onClick={() => void query.refetch()} disabled={query.isFetching} aria-busy={query.isFetching}>
            {query.isFetching ? <span className="tb-admin-spinner" aria-hidden="true" /> : <RefreshCw size={14} />} Refresh
          </button>
          <button className="primary-button" type="button" onClick={runFetchNow} disabled={fetchNow.isPending} aria-busy={fetchNow.isPending}>
            {fetchNow.isPending ? <span className="tb-admin-spinner" aria-hidden="true" /> : <RefreshCw size={14} />} Fetch now
          </button>
        </div>
      </header>

      {message && <div className={messageKind === "error" ? "test-notice error" : "test-notice"} role={messageKind === "error" ? "alert" : "status"}>{messageKind === "error" ? <AlertTriangle size={14} /> : <Check size={14} />}<span>{message}</span></div>}

      <section className="settings-card" aria-label="Tender sources">
        <div className="api-access-section-heading"><h2>Sources</h2><span className="admin-live-chip"><Globe2 size={13} /> {enabledCount}/{rows.length} enabled</span></div>
        {query.isLoading && <div role="status">Loading sources…</div>}
        {query.isError && <div className="admin-ops-empty error" role="alert">Sources could not be read. {query.error.message}</div>}
        {query.data && rows.length === 0 && <div className="empty-records">No tender sources are configured.</div>}
        {selected.size > 0 && (
          <div className="tb-admin-bulkbar" role="region" aria-label="Bulk source actions">
            <span>{selected.size} source{selected.size === 1 ? "" : "s"} selected</span>
            <div className="tb-admin-action-buttons">
              <button className="primary-button" type="button" disabled={toggleBulk.isPending} onClick={() => setEnabledBulk(true)}>{toggleBulk.isPending ? <span className="tb-admin-spinner" aria-hidden="true" /> : <Check size={14} />} Enable selected</button>
              <button className="secondary-button" type="button" disabled={toggleBulk.isPending} onClick={() => setEnabledBulk(false)}>{toggleBulk.isPending ? <span className="tb-admin-spinner" aria-hidden="true" /> : <Ban size={14} />} Disable selected</button>
              <button className="secondary-button" type="button" onClick={() => setSelected(new Set())}>Clear selection</button>
            </div>
          </div>
        )}
        {rows.length > 0 && (
          <div className="admin-ops-table-wrap" role="region" tabIndex={0} aria-label="Tender sources">
            <table className="admin-ops-table">
              <thead><tr><th><input type="checkbox" checked={allSelected} onChange={toggleSelectAll} aria-label="Select all sources" /></th><th>Source</th><th>Country</th><th>Kind</th><th>Adapter</th><th>Tenders</th><th>Last sync</th><th>Status</th><th>Last error</th><th aria-label="Enabled" /></tr></thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className={`tb-admin-row tb-admin-row-sync-${row.lastStatus ?? "never"}`}>
                    <td><input type="checkbox" checked={selected.has(row.id)} onChange={() => toggleSelect(row.id)} aria-label={`Select ${row.label}`} /></td>
                    <td><strong>{row.label}</strong><small>{row.key}</small></td>
                    <td><span className="tb-admin-flag" aria-hidden="true">{flagFor(row.countryCode)}</span>{row.countryCode || "—"}</td>
                    <td>{row.kind}</td>
                    <td>{row.adapter}</td>
                    <td>{row.tenderCount.toLocaleString()}</td>
                    <td>{dateText(row.lastSyncAt)}</td>
                    <td><span className={`tb-admin-chip tb-admin-sync-${row.lastStatus ?? "never"}`}>{row.lastStatus ?? "never run"}</span></td>
                    <td>{row.lastError ? <span className="tb-admin-error" title={row.lastError}>{row.lastError}</span> : "—"}</td>
                    <td>
                      <button className={row.enabled ? "primary-button" : "secondary-button"} type="button" disabled={toggle.isPending} aria-busy={toggle.isPending} onClick={() => setEnabled(row, !row.enabled)}>
                        {toggle.isPending && <span className="tb-admin-spinner" aria-hidden="true" />}{row.enabled ? "Enabled · disable" : "Disabled · enable"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="admin-ops-note" role="note"><Activity size={14} /> The interval column is the polling cadence the worker respects; a source that has never run shows “never run”. Health is written by the ingestion worker after each cycle.</p>
      </section>
    </div>
  );
}

type WizardFieldReport = { field: string; label: string; pending: number; handled: number; present: number };
type WizardSettings = {
  contractValueMinUsdMinor: number;
  contractValueMaxUsdMinor: number;
  qualificationMinUsdMinor: number;
  qualificationMaxUsdMinor: number;
};
type WizardReport = {
  totalTenders: number;
  truncated: boolean;
  fields: WizardFieldReport[];
  settings: WizardSettings;
  generatedAt: string;
};

/** Integer minor units → the plain USD figure an input shows (no separators). */
function dollarsFromMinor(minor: number): string {
  return String(Math.round(Number(minor)) / 100);
}

/** A USD input figure → integer minor units, or NaN when it is not a valid amount. */
function minorFromDollars(value: string): number {
  const num = Number(String(value).replace(/[,\s]/g, ""));
  if (!Number.isFinite(num)) return NaN;
  const minor = Math.round(num * 100);
  return Number.isSafeInteger(minor) ? minor : NaN;
}

/**
 * The administrator Auto Wizard console (Stage 9).
 *
 * Thousands of ingested tenders arrive with blanks. The wizard fills them without
 * a single manual edit: the administrator sets the contract-value and
 * qualification-amount USD ranges, reads the report of what is still unassigned,
 * and runs the wizard. Values are varied, never re-assigned, and survive the next
 * ingestion cycle. No figure is computed here — the page renders only what the
 * server returns.
 */
export function AdminTenderAutoWizard() {
  const utils = trpc.useUtils();
  const reportQuery = trpc.adminOperations.tenderAutoWizard.report.useQuery(undefined, { refetchOnWindowFocus: true });
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<"success" | "error">("success");
  const [drafts, setDrafts] = useState({ contractMin: "", contractMax: "", qualMin: "", qualMax: "" });
  // Once the administrator edits a bound, stop re-seeding the fields from the
  // server so a refetch cannot clobber an in-progress edit.
  const draftTouched = useRef(false);

  useEffect(() => {
    const settings = reportQuery.data?.settings;
    if (!settings || draftTouched.current) return;
    setDrafts({
      contractMin: dollarsFromMinor(settings.contractValueMinUsdMinor),
      contractMax: dollarsFromMinor(settings.contractValueMaxUsdMinor),
      qualMin: dollarsFromMinor(settings.qualificationMinUsdMinor),
      qualMax: dollarsFromMinor(settings.qualificationMaxUsdMinor),
    });
  }, [reportQuery.data]);

  const saveSettings = trpc.adminOperations.tenderAutoWizard.updateSettings.useMutation({
    onSuccess: () => {
      draftTouched.current = false;
      setMessageKind("success");
      setMessage("Ranges saved and audited.");
      void utils.adminOperations.tenderAutoWizard.report.invalidate();
    },
    onError: (error) => {
      setMessageKind("error");
      setMessage(error.message);
    },
  });

  const run = trpc.adminOperations.tenderAutoWizard.run.useMutation({
    onSuccess: (result) => {
      draftTouched.current = false;
      const fieldLabels: Record<string, string> = {};
      for (const field of reportQuery.data?.fields ?? []) fieldLabels[field.field] = field.label;
      const parts = Object.entries(result.assigned)
        .filter(([, count]) => count > 0)
        .map(([field, count]) => `${fieldLabels[field] ?? field}: ${count.toLocaleString()}`);
      setMessageKind("success");
      setMessage(
        `Wizard complete: ${result.totalAssigned.toLocaleString()} value(s) assigned across ${result.scanned.toLocaleString()} tender(s)` +
          (result.reachedCap ? " (row cap reached — run again to continue)." : ".") +
          (parts.length ? ` ${parts.join(" · ")}` : ""),
      );
      void utils.adminOperations.tenderAutoWizard.report.invalidate();
    },
    onError: (error) => {
      setMessageKind("error");
      setMessage(error.message);
    },
  });

  const report = reportQuery.data as WizardReport | undefined;
  const fields = report?.fields ?? [];
  const totalPending = fields.reduce((sum, field) => sum + field.pending, 0);

  const onDraft = (key: keyof typeof drafts, value: string) => {
    draftTouched.current = true;
    setDrafts((current) => ({ ...current, [key]: value }));
  };

  // Reads the four on-screen bounds, failing closed when any is not a whole/valid USD amount.
  const parseDrafts = (): { ok: true; value: WizardSettings } | { ok: false; error: string } => {
    const contractMin = minorFromDollars(drafts.contractMin);
    const contractMax = minorFromDollars(drafts.contractMax);
    const qualMin = minorFromDollars(drafts.qualMin);
    const qualMax = minorFromDollars(drafts.qualMax);
    if (![contractMin, contractMax, qualMin, qualMax].every((value) => Number.isSafeInteger(value))) {
      return { ok: false, error: "Enter a valid USD amount for all four bounds." };
    }
    if (contractMin > contractMax) {
      return { ok: false, error: "The contract value minimum cannot be greater than its maximum." };
    }
    if (qualMin > qualMax) {
      return { ok: false, error: "The qualification amount minimum cannot be greater than its maximum." };
    }
    return {
      ok: true,
      value: {
        contractValueMinUsdMinor: contractMin,
        contractValueMaxUsdMinor: contractMax,
        qualificationMinUsdMinor: qualMin,
        qualificationMaxUsdMinor: qualMax,
      },
    };
  };

  const saveRanges = () => {
    const parsed = parseDrafts();
    if (!parsed.ok) {
      setMessageKind("error");
      setMessage(parsed.error);
      return;
    }
    saveSettings.mutate(parsed.value);
  };

  const runWizard = async () => {
    if (run.isPending || saveSettings.isPending) return;
    const reason = window.prompt(
      "Run the Auto Wizard? It fills every blank contract value, qualification amount, expected payout, procedure, tender type and industry that has not been assigned yet. Enter the administrator reason (3–500 characters).",
      "",
    );
    if (reason === null) return;
    if (reason.trim().length < 3) {
      setMessageKind("error");
      setMessage("Enter an administrator reason of at least 3 characters.");
      return;
    }
    // Persist any range edits still on screen before running, so "change the range,
    // then run" is one action and the run uses exactly the bounds the admin sees.
    // The run still touches only the tenders that are missing a value.
    if (draftTouched.current) {
      const parsed = parseDrafts();
      if (!parsed.ok) {
        setMessageKind("error");
        setMessage(parsed.error);
        return;
      }
      try {
        await saveSettings.mutateAsync(parsed.value);
      } catch {
        return; // saveSettings.onError already surfaced the message
      }
    }
    run.mutate({ reason: reason.trim() });
  };

  return (
    <div className="arb-page portal-page admin-tender-page">
      <header className="portal-page-top">
        <div>
          <div className="eyebrow">Tender Bid · Auto Wizard</div>
          <h1>Auto Wizard</h1>
          <p>Thousands of ingested tenders arrive with blanks. Set the USD ranges once, then run the wizard to fill every missing contract value, qualification amount, expected payout, procedure, tender type and industry. Values are varied, only blanks are ever filled, a value that has already been assigned is never re-assigned, and every wizard value survives the next ingestion cycle.</p>
        </div>
        <div className="tb-admin-action-buttons">
          <button className="secondary-button" type="button" onClick={() => void reportQuery.refetch()} disabled={reportQuery.isFetching} aria-busy={reportQuery.isFetching}>
            {reportQuery.isFetching ? <span className="tb-admin-spinner" aria-hidden="true" /> : <RefreshCw size={14} />} Refresh
          </button>
          <button className="primary-button" type="button" onClick={() => void runWizard()} disabled={run.isPending || saveSettings.isPending} aria-busy={run.isPending || saveSettings.isPending}>
            {run.isPending || saveSettings.isPending ? <span className="tb-admin-spinner" aria-hidden="true" /> : <Sparkles size={14} />} Run wizard
          </button>
        </div>
      </header>

      {message && <div className={messageKind === "error" ? "test-notice error" : "test-notice"} role={messageKind === "error" ? "alert" : "status"}>{messageKind === "error" ? <AlertTriangle size={14} /> : <Check size={14} />}<span>{message}</span></div>}

      <section className="settings-card" aria-label="Assignment report">
        <div className="api-access-section-heading">
          <h2>Assignment report</h2>
          <span className="admin-live-chip"><Activity size={13} /> {totalPending.toLocaleString()} not yet assigned</span>
        </div>
        {reportQuery.isLoading && <div role="status">Reading tenders…</div>}
        {reportQuery.isError && <div className="admin-ops-empty error" role="alert">The report could not be read. {reportQuery.error.message}</div>}
        {report && (
          <>
            <p className="admin-ops-note" role="note"><ShieldCheck size={14} /> Scanned {report.totalTenders.toLocaleString()} tender(s){report.truncated ? " (scan bound reached — figures cover the scanned page; run the wizard to progress)" : ""}. “Not yet assigned” is exactly what the next run fills; “Assigned” already carries a wizard or administrator value and is never touched again.</p>
            <div className="admin-ops-table-wrap" role="region" tabIndex={0} aria-label="Auto Wizard report">
              <table className="admin-ops-table">
                <thead><tr><th>Field</th><th>Not yet assigned</th><th>Assigned</th><th>From source</th></tr></thead>
                <tbody>
                  {fields.map((field) => (
                    <tr key={field.field}>
                      <td><strong>{field.label}</strong><small>{field.field}</small></td>
                      <td>{field.pending > 0 ? <span className="tb-admin-chip tb-admin-sync-partial">{field.pending.toLocaleString()}</span> : <span className="tb-admin-chip tb-admin-sync-ok">0</span>}</td>
                      <td>{field.handled.toLocaleString()}</td>
                      <td>{field.present.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="settings-card" aria-label="Auto Wizard ranges">
        <div className="api-access-section-heading"><h2>Ranges</h2><span className="admin-live-chip"><Sparkles size={13} /> used when a value is missing</span></div>
        <div className="tb-wizard-ranges">
          <label className="tb-wizard-field">
            <span>Contract value — minimum (USD)</span>
            <input type="number" min={0} step="0.01" inputMode="decimal" value={drafts.contractMin} onChange={(event) => onDraft("contractMin", event.target.value)} />
          </label>
          <label className="tb-wizard-field">
            <span>Contract value — maximum (USD)</span>
            <input type="number" min={0} step="0.01" inputMode="decimal" value={drafts.contractMax} onChange={(event) => onDraft("contractMax", event.target.value)} />
          </label>
          <label className="tb-wizard-field">
            <span>Qualification amount — minimum (USD)</span>
            <input type="number" min={0} step="0.01" inputMode="decimal" value={drafts.qualMin} onChange={(event) => onDraft("qualMin", event.target.value)} />
          </label>
          <label className="tb-wizard-field">
            <span>Qualification amount — maximum (USD)</span>
            <input type="number" min={0} step="0.01" inputMode="decimal" value={drafts.qualMax} onChange={(event) => onDraft("qualMax", event.target.value)} />
          </label>
        </div>
        <div className="tb-admin-action-buttons">
          <button className="secondary-button" type="button" onClick={saveRanges} disabled={saveSettings.isPending} aria-busy={saveSettings.isPending}>
            {saveSettings.isPending ? <span className="tb-admin-spinner" aria-hidden="true" /> : <Check size={14} />} Save ranges
          </button>
        </div>
        <p className="admin-ops-note" role="note"><ShieldCheck size={14} /> Each missing contract value draws a different figure from the contract-value range; each missing qualification amount draws from the qualification range. Expected payout, procedure, tender type and industry are drawn at random from the configured vocabularies; an industry is taken from the industries already present. Edited a bound? Just press Run wizard — the new range is saved and applied to the tenders still missing a value only; anything already assigned keeps its figure. Every change and run is audited.</p>
      </section>
    </div>
  );
}

type DeadlineSettings = { windowDays: number; extendDays: number };
type DeadlinePreviewRow = {
  id: number;
  title: string;
  countryCode: string;
  status: string;
  bidCloseAt: string;
  alreadyOverridden: boolean;
};
type DeadlineReport = {
  generatedAt: string;
  settings: DeadlineSettings;
  expiringSoon: number;
  alreadyExtended: number;
  openForBidding: number;
  truncated: boolean;
  preview: DeadlinePreviewRow[];
};

/** Reads a whole-number day count from an input, or NaN when it is not a valid count. */
function dayCountFromInput(value: string): number {
  const num = Number(String(value).replace(/[,\s]/g, ""));
  return Number.isSafeInteger(num) && num >= 1 ? num : NaN;
}

/**
 * The administrator Tender Deadlines console (follow-up).
 *
 * Ingestion dates a tender's bidding window from the source, but buyers routinely
 * extend real notices. Set how many days ahead counts as "expiring soon" and how
 * many days to add, preview exactly which tenders will move, then extend them all
 * in one audited action. Only the bidding-expiry date (shown to customers as
 * "Bidding expires") is moved; the original source date is captured as an
 * override so ingestion never overwrites the extension and it can be reverted
 * from the corrections menu. No figure is computed here — the page renders only
 * what the server returns.
 */
export function AdminTenderDeadlines() {
  const utils = trpc.useUtils();
  const reportQuery = trpc.adminOperations.tenderDeadlines.report.useQuery(undefined, { refetchOnWindowFocus: true });
  const [message, setMessage] = useState("");
  const [messageKind, setMessageKind] = useState<"success" | "error">("success");
  const [drafts, setDrafts] = useState({ windowDays: "", extendDays: "" });
  // Once the administrator edits a bound, stop re-seeding the fields from the
  // server so a refetch cannot clobber an in-progress edit.
  const draftTouched = useRef(false);

  useEffect(() => {
    const settings = reportQuery.data?.settings;
    if (!settings || draftTouched.current) return;
    setDrafts({ windowDays: String(settings.windowDays), extendDays: String(settings.extendDays) });
  }, [reportQuery.data]);

  const saveSettings = trpc.adminOperations.tenderDeadlines.updateSettings.useMutation({
    onSuccess: () => {
      draftTouched.current = false;
      setMessageKind("success");
      setMessage("Window and extension saved and audited.");
      void utils.adminOperations.tenderDeadlines.report.invalidate();
    },
    onError: (error) => {
      setMessageKind("error");
      setMessage(error.message);
    },
  });

  const run = trpc.adminOperations.tenderDeadlines.run.useMutation({
    onSuccess: (result) => {
      draftTouched.current = false;
      setMessageKind("success");
      setMessage(
        `Extension complete: ${result.extended.toLocaleString()} tender(s) moved ${result.extendDays.toLocaleString()} day(s) forward from ${result.windowDays.toLocaleString()}-day window across ${result.scanned.toLocaleString()} scanned` +
          (result.reachedCap ? " (row cap reached — run again to continue)." : "."),
      );
      void utils.adminOperations.tenderDeadlines.report.invalidate();
    },
    onError: (error) => {
      setMessageKind("error");
      setMessage(error.message);
    },
  });

  const report = reportQuery.data as DeadlineReport | undefined;
  const preview = report?.preview ?? [];

  const onDraft = (key: keyof typeof drafts, value: string) => {
    draftTouched.current = true;
    setDrafts((current) => ({ ...current, [key]: value }));
  };

  // Reads the two on-screen values, failing closed when either is not a whole count of days.
  const parseDrafts = (): { ok: true; value: DeadlineSettings } | { ok: false; error: string } => {
    const windowDays = dayCountFromInput(drafts.windowDays);
    const extendDays = dayCountFromInput(drafts.extendDays);
    if (!Number.isSafeInteger(windowDays) || !Number.isSafeInteger(extendDays)) {
      return { ok: false, error: "Enter a whole number of days for both the window and the extension." };
    }
    return { ok: true, value: { windowDays, extendDays } };
  };

  const saveWindow = () => {
    const parsed = parseDrafts();
    if (!parsed.ok) {
      setMessageKind("error");
      setMessage(parsed.error);
      return;
    }
    saveSettings.mutate(parsed.value);
  };

  const runExtension = async () => {
    if (run.isPending || saveSettings.isPending) return;
    const reason = window.prompt(
      "Extend the bidding-expiry date of every tender closing within the configured window? Only the bidding-expiry date is moved and the original source date is kept so it can be reverted. Enter the administrator reason (3–500 characters).",
      "",
    );
    if (reason === null) return;
    if (reason.trim().length < 3) {
      setMessageKind("error");
      setMessage("Enter an administrator reason of at least 3 characters.");
      return;
    }
    // Persist any window edits still on screen before running, so "change the
    // window, then extend" is one action and the run uses exactly the values the
    // administrator sees.
    if (draftTouched.current) {
      const parsed = parseDrafts();
      if (!parsed.ok) {
        setMessageKind("error");
        setMessage(parsed.error);
        return;
      }
      try {
        await saveSettings.mutateAsync(parsed.value);
      } catch {
        return; // saveSettings.onError already surfaced the message
      }
    }
    run.mutate({ reason: reason.trim() });
  };

  return (
    <div className="arb-page portal-page admin-tender-page">
      <header className="portal-page-top">
        <div>
          <div className="eyebrow">Tender Bid · Deadlines</div>
          <h1>Tender Deadlines</h1>
          <p>Buyers routinely extend real notices. Set how many days ahead counts as “expiring soon” and how many days to add, preview exactly which tenders will move, then extend them all in one audited action. Only each tender's bidding-expiry date — the date customers see as “Bidding expires” — is moved forward; the original source date is kept as an override, so ingestion never overwrites the extension and it can be reverted from the corrections menu.</p>
        </div>
        <div className="tb-admin-action-buttons">
          <button className="secondary-button" type="button" onClick={() => void reportQuery.refetch()} disabled={reportQuery.isFetching} aria-busy={reportQuery.isFetching}>
            {reportQuery.isFetching ? <span className="tb-admin-spinner" aria-hidden="true" /> : <RefreshCw size={14} />} Refresh
          </button>
          <button className="primary-button" type="button" onClick={() => void runExtension()} disabled={run.isPending || saveSettings.isPending} aria-busy={run.isPending || saveSettings.isPending}>
            {run.isPending || saveSettings.isPending ? <span className="tb-admin-spinner" aria-hidden="true" /> : <CalendarClock size={14} />} Run extension
          </button>
        </div>
      </header>

      {message && <div className={messageKind === "error" ? "test-notice error" : "test-notice"} role={messageKind === "error" ? "alert" : "status"}>{messageKind === "error" ? <AlertTriangle size={14} /> : <Check size={14} />}<span>{message}</span></div>}

      <section className="settings-card" aria-label="Closing soon report">
        <div className="api-access-section-heading">
          <h2>Closing soon</h2>
          <span className="admin-live-chip"><CalendarClock size={13} /> {report ? `${report.expiringSoon.toLocaleString()} expiring within ${report.settings.windowDays.toLocaleString()} day(s)` : "reading…"}</span>
        </div>
        {reportQuery.isLoading && <div role="status">Reading tender deadlines…</div>}
        {reportQuery.isError && <div className="admin-ops-empty error" role="alert">The deadline report could not be read. {reportQuery.error.message}</div>}
        {report && (
          <>
            <div className="tb-deadline-stats">
              <div className="tb-deadline-stat"><span className="tb-deadline-stat-value">{report.expiringSoon.toLocaleString()}</span><span className="tb-deadline-stat-label">Expiring soon</span></div>
              <div className="tb-deadline-stat"><span className="tb-deadline-stat-value">{report.alreadyExtended.toLocaleString()}</span><span className="tb-deadline-stat-label">Already extended</span></div>
              <div className="tb-deadline-stat"><span className="tb-deadline-stat-value">{report.openForBidding.toLocaleString()}</span><span className="tb-deadline-stat-label">Open for bidding</span></div>
            </div>
            <p className="admin-ops-note" role="note"><ShieldCheck size={14} /> “Expiring soon” is exactly what the run moves: every tender whose bidding window closes within {report.settings.windowDays.toLocaleString()} day(s) and is not already awarded or closed. The run adds {report.settings.extendDays.toLocaleString()} day(s){report.truncated ? " (scan bound reached — figures cover the scanned page; run the extension to progress)" : ""}.</p>
            {preview.length === 0 && <div className="empty-records">No tender is closing within the configured window.</div>}
            {preview.length > 0 && (
              <div className="admin-ops-table-wrap" role="region" tabIndex={0} aria-label="Expiring soon tenders">
                <table className="admin-ops-table">
                  <thead><tr><th>Tender</th><th>Country</th><th>Status</th><th>Bidding expires</th><th>Extended before</th></tr></thead>
                  <tbody>
                    {preview.map((row) => (
                      <tr key={row.id} className="tb-admin-row">
                        <td><strong>{row.title}</strong><small>#{row.id}</small></td>
                        <td><span className="tb-admin-flag" aria-hidden="true">{flagFor(row.countryCode)}</span>{row.countryCode || "—"}</td>
                        <td><span className={`tb-admin-tender-chip tb-admin-tender-${row.status}`}>{row.status}</span></td>
                        <td>{dateText(row.bidCloseAt)}</td>
                        <td>{row.alreadyOverridden ? <span className="tb-admin-override-badge">Yes</span> : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </section>

      <section className="settings-card" aria-label="Window and extension">
        <div className="api-access-section-heading"><h2>Window &amp; extension</h2><span className="admin-live-chip"><CalendarClock size={13} /> used when the extension runs</span></div>
        <div className="tb-wizard-ranges">
          <label className="tb-wizard-field">
            <span>Expiring soon — within how many days</span>
            <input type="number" min={1} step="1" inputMode="numeric" value={drafts.windowDays} onChange={(event) => onDraft("windowDays", event.target.value)} />
          </label>
          <label className="tb-wizard-field">
            <span>Extend by — how many days</span>
            <input type="number" min={1} step="1" inputMode="numeric" value={drafts.extendDays} onChange={(event) => onDraft("extendDays", event.target.value)} />
          </label>
        </div>
        <div className="tb-admin-action-buttons">
          <button className="secondary-button" type="button" onClick={saveWindow} disabled={saveSettings.isPending} aria-busy={saveSettings.isPending}>
            {saveSettings.isPending ? <span className="tb-admin-spinner" aria-hidden="true" /> : <Check size={14} />} Save window
          </button>
        </div>
        <p className="admin-ops-note" role="note"><ShieldCheck size={14} /> A tender is extended only while its bidding window is still open and closes within the window above; awarded and closed tenders are never touched. The first extension captures the original source date, so re-running extends further and the corrections menu can still revert to the real date. Every change and run is audited.</p>
      </section>
    </div>
  );
}

export default AdminTenderBids;
