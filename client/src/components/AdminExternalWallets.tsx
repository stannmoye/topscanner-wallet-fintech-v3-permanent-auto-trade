import { Fragment, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Bitcoin,
  Check,
  Flag,
  History,
  Landmark,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  ToggleLeft,
  ToggleRight,
  Unlock,
  XCircle,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  EXTERNAL_WALLET_EVENT_LABELS,
  EXTERNAL_WALLET_STATUS_LABELS,
  maskExternalWalletIdentifier,
  type ExternalWalletType,
} from "@shared/external-wallets";
import "../bank-deposits.css";
import "../crypto-deposits.css";
import "../external-wallets.css";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";

/**
 * Administrator console for linked external wallets.
 *
 * A customer may link up to three external wallets they own — a bank account, a
 * crypto wallet and a payment-app / e-wallet. Each is a READ-ONLY reference:
 *
 *  - This console controls which of the three types customers may link.
 *  - An administrator may REVIEW a link: verify, reject, lock, unlock, flag or
 *    add a note.
 *
 * There is deliberately NO withdrawal, transfer, debit, sweep or balance action
 * of any kind. An administrator can never move a customer's external funds, and
 * no control here changes any wallet balance. That is a product safety boundary,
 * not a missing feature.
 */

type TypeView = {
  type: ExternalWalletType;
  label: string;
  shortLabel: string;
  description: string;
  enabled: boolean;
};

type QueueItem = {
  id: number;
  userId: number;
  walletType: ExternalWalletType;
  label: string;
  identifier: string;
  network: string | null;
  provider: string | null;
  holderName: string | null;
  status: string;
  flagged: boolean;
  flagReason: string | null;
  reviewNote: string | null;
  verifiedAt: string | null;
  lockedAt: string | null;
  rejectedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  customerName: string | null;
  customerEmail: string | null;
};

type Analytics = {
  types: { type: string; label: string; enabled: boolean; pending: number; verified: number; rejected: number; locked: number; count: number }[];
  pendingCount: number;
  verifiedCount: number;
  lockedCount: number;
  flaggedCount: number;
};

type ReviewAction = "verify" | "reject" | "lock" | "unlock" | "flag" | "unflag" | "note";

const TYPE_ICON: Record<ExternalWalletType, typeof Landmark> = {
  BANK: Landmark,
  CRYPTO: Bitcoin,
  EWALLET: Smartphone,
};

const STATUS_FILTERS = [
  { value: "", label: "All statuses" },
  { value: "pending_verification", label: "Pending verification" },
  { value: "verified", label: "Verified" },
  { value: "rejected", label: "Rejected" },
  { value: "locked", label: "Locked" },
] as const;

const TYPE_FILTERS = [
  { value: "", label: "All types" },
  { value: "BANK", label: "Bank account" },
  { value: "CRYPTO", label: "Crypto wallet" },
  { value: "EWALLET", label: "E-wallet" },
] as const;

const ACTION_LABELS: Record<ReviewAction, string> = {
  verify: "Verify ownership",
  reject: "Reject link",
  lock: "Lock wallet",
  unlock: "Unlock wallet",
  flag: "Flag for attention",
  unflag: "Clear flag",
  note: "Add review note",
};

/** Actions that require a clear administrator note (mirrors the server rule). */
const NOTE_REQUIRED: ReviewAction[] = ["reject", "lock", "flag", "note"];

function statusClass(status: string): string {
  switch (status) {
    case "verified": return "is-verified";
    case "rejected": return "is-rejected";
    case "locked": return "is-locked";
    default: return "is-pending";
  }
}

function statusLabel(status: string): string {
  return EXTERNAL_WALLET_STATUS_LABELS[status as keyof typeof EXTERNAL_WALLET_STATUS_LABELS] || status;
}

function shorten(value: string, head = 14, tail = 10): string {
  const text = String(value ?? "");
  return text.length > head + tail + 1 ? `${text.slice(0, head)}…${text.slice(-tail)}` : text;
}

function downloadCsv(filename: string, contents: string) {
  const blob = new Blob([contents], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function queueToCsv(items: QueueItem[]): string {
  const header = ["Customer", "Email", "Type", "Label", "Identifier", "Network", "Provider", "Status", "Flagged", "Flag reason", "Created at"];
  const rows = items.map((item) => [
    item.customerName || `Customer ${item.userId}`,
    item.customerEmail || "",
    item.walletType,
    item.label,
    item.identifier,
    item.network || "",
    item.provider || "",
    statusLabel(item.status),
    item.flagged ? "yes" : "no",
    item.flagReason || "",
    item.createdAt ? new Date(item.createdAt).toISOString() : "",
  ]);
  return [header, ...rows]
    .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
    .join("\n");
}

/** Lazy per-wallet audit trail, loaded only for the expanded row. */
function WalletTimeline({ walletId }: { walletId: number }) {
  const events = trpc.adminOperations.externalWalletEvents.useQuery({ walletId });
  if (events.isLoading) return <p className="bank-deposit-timeline-empty" role="status">Loading audit trail…</p>;
  if (events.isError) return <p className="bank-deposit-timeline-empty">The audit trail could not be loaded.</p>;
  const rows = events.data || [];
  if (!rows.length) return <p className="bank-deposit-timeline-empty">No events recorded yet.</p>;
  return (
    <ol className="bank-deposit-timeline">
      {rows.map((event: any) => (
        <li key={event.id}>
          <span className="bank-deposit-timeline-dot" aria-hidden="true" />
          <div>
            <strong>{EXTERNAL_WALLET_EVENT_LABELS[event.event] || event.event}</strong>
            <small>
              {event.createdAt ? new Date(event.createdAt).toLocaleString() : ""}
              {event.actorType === "admin" ? " · review desk" : event.actorType === "customer" ? " · customer" : " · automatic"}
            </small>
            {event.detail && <p>{event.detail}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Which review actions apply to a wallet in its current state. */
function availableActions(item: QueueItem): ReviewAction[] {
  const actions: ReviewAction[] = [];
  if (item.status !== "rejected" && item.status !== "locked") actions.push("verify");
  if (item.status !== "rejected") actions.push("reject");
  if (item.status !== "locked" && item.status !== "rejected") actions.push("lock");
  if (item.status === "locked") actions.push("unlock");
  if (item.flagged) actions.push("unflag");
  else actions.push("flag");
  actions.push("note");
  return actions;
}

export function AdminExternalWallets() {
  const settingsQuery = trpc.adminOperations.externalWalletSettings.useQuery(undefined, { refetchOnWindowFocus: true });
  const analyticsQuery = trpc.adminOperations.externalWalletAnalytics.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(30_000, query.state.fetchFailureCount) });

  const [statusFilter, setStatusFilter] = useState<string>("");
  const [typeFilter, setTypeFilter] = useState<string>("");
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [flash, setFlash] = useState("");

  const queue = trpc.adminOperations.externalWallets.useQuery(
    {
      ...(statusFilter ? { status: statusFilter as any } : {}),
      ...(typeFilter ? { walletType: typeFilter as ExternalWalletType } : {}),
      ...(flaggedOnly ? { flaggedOnly: true } : {}),
    },
    { refetchInterval: (query) => visibilityAwareRefetchInterval(20_000, query.state.fetchFailureCount) },
  );

  const settings = settingsQuery.data as { types: TypeView[] } | undefined;

  // --- Settings draft: which of the three link types are open ---
  const [typeDrafts, setTypeDrafts] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!settings) return;
    const next: Record<string, boolean> = {};
    for (const entry of settings.types) next[entry.type] = entry.enabled;
    setTypeDrafts(next);
  }, [settings]);

  const saveSettings = trpc.adminOperations.saveExternalWalletSettings.useMutation({
    onSuccess: () => { setFlash("Type availability saved."); void settingsQuery.refetch(); },
    onError: (error) => setFlash(error.message),
  });

  const submitSettings = () => {
    if (!settings) return;
    const types: Record<string, { enabled: boolean }> = {};
    for (const entry of settings.types) types[entry.type] = { enabled: typeDrafts[entry.type] !== false };
    setFlash("");
    saveSettings.mutate({ types: types as any });
  };

  // --- Review queue ---
  const [expandedRow, setExpandedRow] = useState<number | null>(null);
  const [reviewFor, setReviewFor] = useState<{ item: QueueItem; action: ReviewAction } | null>(null);
  const [reviewNote, setReviewNote] = useState("");

  const review = trpc.adminOperations.reviewExternalWallet.useMutation({
    onSuccess: () => {
      setFlash("Review action recorded on the audit trail.");
      setReviewFor(null);
      void queue.refetch();
      void analyticsQuery.refetch();
    },
    onError: (error) => setFlash(error.message),
  });

  const beginReview = (item: QueueItem, action: ReviewAction) => {
    setReviewFor({ item, action });
    setReviewNote("");
    setFlash("");
  };

  const submitReview = () => {
    if (!reviewFor) return;
    const { item, action } = reviewFor;
    const note = reviewNote.trim();
    if (NOTE_REQUIRED.includes(action) && note.length < 3) return setFlash("A clear administrator note (3–500 characters) is required for this action.");
    review.mutate({ walletId: item.id, action, ...(note ? { note } : {}) });
  };

  const queueItems = (queue.data?.items ?? []) as QueueItem[];
  const analytics = analyticsQuery.data as Analytics | undefined;

  const metrics = useMemo(() => {
    if (!analytics) return [];
    return [
      { key: "pending", label: "Awaiting review", value: String(analytics.pendingCount), hint: "Pending verification" },
      { key: "verified", label: "Verified", value: String(analytics.verifiedCount), hint: "Ownership confirmed" },
      { key: "locked", label: "Locked", value: String(analytics.lockedCount), hint: "Frozen by the desk" },
      { key: "flagged", label: "Flagged", value: String(analytics.flaggedCount), hint: "Marked for attention" },
    ];
  }, [analytics]);

  const exportCsv = () => {
    downloadCsv(`linked-external-wallets-${new Date().toISOString().slice(0, 10)}.csv`, queueToCsv(queueItems));
  };

  return (
    <div className="arb-page portal-page admin-bank-deposits">
      <header className="portal-page-top">
        <div>
          <div className="eyebrow">Finance · Linked wallets</div>
          <h1>Linked external wallets</h1>
          <p>Customers link up to three accounts they own — a bank account, a crypto wallet and a payment app. Each is a read-only reference: linked wallets are never debited, swept or withdrawn from this console, and an administrator can never move a customer&apos;s external funds.</p>
        </div>
        <button className="secondary-button" type="button" onClick={() => { void settingsQuery.refetch(); void queue.refetch(); void analyticsQuery.refetch(); }} disabled={settingsQuery.isFetching || queue.isFetching}>
          <RefreshCw size={14} /> Refresh
        </button>
      </header>

      {flash && <div className={`bank-admin-flash ${/saved|recorded/i.test(flash) ? "success" : "error"}`} role="status">{flash}</div>}

      <div className="bank-admin-flash" role="note">
        <ShieldCheck size={14} /> This desk is review-only. There is no withdrawal, transfer, debit or sweep action for a linked wallet — an administrator can only verify, reject, lock, unlock, flag or note a link.
      </div>

      {analytics && (
        <div className="bank-admin-metrics" role="list">
          {metrics.map((metric) => (
            <div className="bank-admin-metric" role="listitem" key={metric.key}>
              <span>{metric.label}</span>
              <strong>{metric.value}</strong>
              <small>{metric.hint}</small>
            </div>
          ))}
          {(analytics.types || []).map((entry) => (
            <div className="bank-admin-metric" role="listitem" key={entry.type}>
              <span>{entry.label}</span>
              <strong>{entry.count}</strong>
              <small>{entry.enabled ? "Open" : "Paused"} · {entry.verified} verified · {entry.pending} pending</small>
            </div>
          ))}
        </div>
      )}

      <section className="settings-card" aria-label="Linked wallet type availability">
        <div className="api-access-section-heading"><h2>Type availability</h2><span className="admin-live-chip"><ShieldCheck size={13} /> Read-only references</span></div>
        {settingsQuery.isLoading && <div className="bank-admin-flash" role="status">Loading settings…</div>}
        {settingsQuery.isError && <div className="bank-admin-flash error" role="alert">Settings could not be loaded.</div>}
        {settings && (
          <>
            <div className="bank-admin-currency-card">
              {settings.types.map((view) => {
                const Icon = TYPE_ICON[view.type];
                const enabled = typeDrafts[view.type] !== false;
                return (
                  <label className="bank-admin-wide" key={view.type} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                    <span style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <Icon size={16} />
                      <span><strong>{view.label}</strong> <small style={{ color: "var(--muted-text,#8ba0b4)" }}>{view.description}</small></span>
                    </span>
                    <button type="button" className={enabled ? "enabled" : ""} aria-pressed={enabled} style={{ display: "inline-flex", alignItems: "center", gap: 6, border: 0, background: "transparent", color: "inherit", cursor: "pointer", fontSize: 12, fontWeight: 800 }} onClick={() => setTypeDrafts((current) => ({ ...current, [view.type]: !enabled }))}>
                      {enabled ? <ToggleRight size={22} /> : <ToggleLeft size={22} />} {enabled ? "Open" : "Paused"}
                    </button>
                  </label>
                );
              })}
            </div>
            <div className="bank-admin-actions">
              <button className="primary-button" type="button" disabled={saveSettings.isPending} onClick={submitSettings}>
                <Check size={14} /> {saveSettings.isPending ? "Saving…" : "Save availability"}
              </button>
            </div>
          </>
        )}
      </section>

      <section className="settings-card" aria-label="Linked wallet review queue">
        <div className="api-access-section-heading">
          <h2>Review queue</h2>
          <div className="form-two">
            <label>
              <span className="sr-only">Filter by status</span>
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                {STATUS_FILTERS.map((filter) => <option key={filter.value} value={filter.value}>{filter.label}</option>)}
              </select>
            </label>
            <label>
              <span className="sr-only">Filter by type</span>
              <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
                {TYPE_FILTERS.map((filter) => <option key={filter.value} value={filter.value}>{filter.label}</option>)}
              </select>
            </label>
            <button type="button" className={`secondary-button${flaggedOnly ? " admin-withdrawal-pin-reset" : ""}`} aria-pressed={flaggedOnly} onClick={() => setFlaggedOnly((value) => !value)}><Flag size={13} /> Flagged only</button>
            <span className="admin-live-chip"><ShieldCheck size={13} /> {queueItems.length} {queueItems.length === 1 ? "wallet" : "wallets"}</span>
            <button className="bank-deposit-export" type="button" disabled={!queueItems.length} onClick={exportCsv}>Export CSV</button>
          </div>
        </div>

        {queue.isLoading && <div role="status">Loading linked wallets…</div>}
        {queue.isError && <div className="admin-ops-empty error" role="alert">The review queue could not be read. {queue.error.message}</div>}
        {!queue.isLoading && !queue.isError && queueItems.length === 0 && <div className="empty-records">No linked wallets match this filter.</div>}

        {queueItems.length > 0 && (
          <div className="admin-ops-table-wrap">
            <table className="admin-ops-table">
              <thead>
                <tr><th>Customer</th><th>Wallet</th><th>Status</th><th aria-label="Actions" /></tr>
              </thead>
              <tbody>
                {queueItems.map((item) => {
                  const expanded = expandedRow === item.id;
                  const Icon = TYPE_ICON[item.walletType] || Landmark;
                  return (
                    <Fragment key={item.id}>
                      <tr>
                        <td>
                          <strong>{item.customerName || item.customerEmail || `Customer ${item.userId}`}</strong>
                          <small>{item.customerEmail || `ID ${item.userId}`}</small>
                          <small>{item.createdAt ? new Date(item.createdAt).toLocaleString() : ""}</small>
                        </td>
                        <td>
                          <strong style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Icon size={13} /> {item.label}</strong>
                          <small className="crypto-admin-mono">{maskExternalWalletIdentifier(item.walletType, item.identifier)}</small>
                          <small>{[item.network, item.provider, item.holderName].filter(Boolean).join(" · ") || "—"}</small>
                        </td>
                        <td>
                          <span className={`bank-deposit-status xw-status ${statusClass(item.status)}`}>{statusLabel(item.status)}</span>
                          {item.flagged && <small><Flag size={11} /> {item.flagReason || "Flagged"}</small>}
                          {item.reviewNote && <small>Note: {item.reviewNote}</small>}
                        </td>
                        <td>
                          <div className="admin-withdrawal-pin-row-actions">
                            {availableActions(item).map((action) => (
                              <button key={action} className="secondary-button" type="button" onClick={() => beginReview(item, action)}>
                                {action === "verify" && <Check size={13} />}
                                {action === "reject" && <XCircle size={13} />}
                                {action === "lock" && <Lock size={13} />}
                                {action === "unlock" && <Unlock size={13} />}
                                {action === "flag" && <Flag size={13} />}
                                {action === "unflag" && <Flag size={13} />}
                                {ACTION_LABELS[action]}
                              </button>
                            ))}
                            <button className="secondary-button" type="button" onClick={() => setExpandedRow(expanded ? null : item.id)}><History size={13} /> {expanded ? "Hide" : "Trail"}</button>
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <tr>
                          <td colSpan={4}><WalletTimeline walletId={item.id} /></td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {reviewFor && (
          <div className="bank-admin-currency-card" role="dialog" aria-label={`${ACTION_LABELS[reviewFor.action]} · wallet ${reviewFor.item.id}`}>
            <div className="bank-admin-currency-head">
              <h3>{ACTION_LABELS[reviewFor.action]} · {reviewFor.item.label}</h3>
              <span className="bank-admin-chip default">{reviewFor.item.customerName || `Customer ${reviewFor.item.userId}`}</span>
            </div>
            <p className="admin-ops-note" role="note"><ShieldCheck size={14} /> This action records a review decision on the audit trail and can notify the customer. It never moves money and never changes any wallet balance.</p>
            <div className="bank-admin-fields">
              <label className="bank-admin-wide">
                {NOTE_REQUIRED.includes(reviewFor.action) ? "Administrator note (required)" : "Administrator note (optional)"}
                <textarea rows={2} value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} placeholder={NOTE_REQUIRED.includes(reviewFor.action) ? "Why this decision is being taken (kept on the record)." : "Optional note for the record."} />
              </label>
            </div>
            <div className="bank-admin-actions">
              <button className="primary-button" type="button" disabled={review.isPending} onClick={submitReview}>
                <Check size={14} /> {review.isPending ? "Saving…" : ACTION_LABELS[reviewFor.action]}
              </button>
              <button className="secondary-button" type="button" disabled={review.isPending} onClick={() => setReviewFor(null)}>Cancel</button>
            </div>
          </div>
        )}

        <p className="admin-ops-note" role="note"><AlertTriangle size={14} /> A linked wallet is a read-only reference the customer controls. Verifying confirms the reference was reviewed; it does not grant the platform custody or any ability to move funds.</p>
      </section>

      <p className="admin-policy-note" role="note"><ShieldCheck size={14} /> Every value on this page is stored server-side. Customers see the three link types you open here in the Link external wallet section of their wallet menu.</p>
    </div>
  );
}

export default AdminExternalWallets;
