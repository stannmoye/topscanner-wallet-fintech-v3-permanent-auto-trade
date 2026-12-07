import { Fragment, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock3,
  Coins,
  Download,
  ExternalLink,
  Gauge,
  History,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  XCircle,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  CRYPTO_DEPOSIT_CHAIN_META,
  CRYPTO_DEPOSIT_CHAINS,
  CRYPTO_DEPOSIT_EVENT_LABELS,
  cryptoDepositExplorerUrl,
  cryptoDepositsToCsv,
  formatChainAmount,
  parseChainAmount,
  type CryptoCsvColumn,
  type CryptoDepositChain,
} from "@shared/crypto-deposits";
import "../bank-deposits.css";
import "../crypto-deposits.css";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";

/**
 * Administrator console for crypto deposits (BTC / ETH / USDT).
 *
 * Three jobs in one surface:
 *  1. Own every setting the customer sees: which chains are open, the minimum
 *     deposit per wallet, the confirmations required, the accepted USDT
 *     contract and how often addresses are polled.
 *  2. Record a detected payment manually (used until the automatic watcher is
 *     running), which notifies every administrator.
 *  3. Review the queue and CREDIT each deposit to the customer's wallet through
 *     the authoritative ledger path. Crediting is always manual.
 *
 * Sweeping is deliberately absent. Moving swept funds to the treasury wallet is
 * an offline, seed-holding operation that must never be reachable from this web
 * console, so that a compromise here cannot move customer funds out.
 */

const CHAINS = CRYPTO_DEPOSIT_CHAINS;
type Chain = CryptoDepositChain;

type ChainView = {
  chain: Chain;
  label: string;
  networkLabel: string;
  assetType: "crypto" | "token";
  walletCode: string;
  decimals: number;
  enabled: boolean;
  minimumMinor: number;
  confirmations: number;
  addressHint: string;
  explorerTransactionBase: string;
  tokenContract?: string;
};

type Settings = {
  chains: ChainView[];
  usdtContract: string;
  watchPolicy: { activeIntervalSeconds: number; quietIntervalSeconds: number; quietAfterHours: number };
};

type QueueItem = {
  id: number;
  userId: number;
  chain: Chain;
  address: string;
  txHash: string;
  logIndex: number;
  amountMinor: number;
  confirmations: number;
  requiredConfirmations: number;
  status: string;
  detectedAt: string | null;
  creditedAt: string | null;
  creditedLedgerId: number | null;
  creditedUsdMinor: number | null;
  note: string | null;
  customerName: string | null;
  customerEmail: string | null;
};

const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "detected", label: "Detected" },
  { value: "confirmed", label: "Confirmed" },
  { value: "credited", label: "Credited" },
  { value: "dismissed", label: "Dismissed" },
] as const;

const CSV_COLUMNS: CryptoCsvColumn[] = [
  { key: "chain", label: "Asset" },
  { key: "amount", label: "Amount" },
  { key: "txHash", label: "Transaction" },
  { key: "address", label: "Deposit address" },
  { key: "confirmations", label: "Confirmations" },
  { key: "status", label: "Status" },
  { key: "customerName", label: "Customer" },
  { key: "customerEmail", label: "Customer email" },
  { key: "creditedLedgerId", label: "Ledger entry" },
  { key: "detectedAt", label: "Detected at" },
  { key: "creditedAt", label: "Credited at" },
];

function statusLabel(status: string): string {
  switch (status) {
    case "detected": return "Detected";
    case "confirmed": return "Confirmed";
    case "credited": return "Credited";
    case "dismissed": return "Dismissed";
    default: return status;
  }
}

function shorten(value: string, head = 12, tail = 10): string {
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

/** Lazy per-deposit audit trail, loaded only for the expanded row. */
function DepositTimeline({ depositId }: { depositId: number }) {
  const events = trpc.adminOperations.cryptoDepositEvents.useQuery({ depositId });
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
            <strong>{CRYPTO_DEPOSIT_EVENT_LABELS[event.event] || event.event}</strong>
            <small>
              {event.createdAt ? new Date(event.createdAt).toLocaleString() : ""}
              {event.actorType === "admin" ? " · deposit desk" : event.actorType === "system" ? " · automatic" : " · customer"}
            </small>
            {event.detail && <p>{event.detail}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

function ChainSettingRow({ view, draft, onChange }: {
  view: ChainView;
  draft: { enabled: boolean; minimumText: string; confirmations: string };
  onChange: (patch: Partial<{ enabled: boolean; minimumText: string; confirmations: string }>) => void;
}) {
  return (
    <div className="bank-admin-fields" style={{ borderTop: "1px solid var(--border-color,rgba(128,150,172,.2))", paddingTop: 12, marginTop: 12 }}>
      <label className="bank-admin-wide" style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <span><strong>{view.label}</strong> · {view.networkLabel} <small style={{ color: "var(--muted-text,#8ba0b4)" }}>(credits your {view.walletCode} wallet)</small></span>
        <button type="button" className={draft.enabled ? "enabled" : ""} aria-pressed={draft.enabled} style={{ display: "inline-flex", alignItems: "center", gap: 6, border: 0, background: "transparent", color: "inherit", cursor: "pointer", fontSize: 12, fontWeight: 800 }} onClick={() => onChange({ enabled: !draft.enabled })}>
          {draft.enabled ? <ToggleRight size={22} /> : <ToggleLeft size={22} />} {draft.enabled ? "Open" : "Paused"}
        </button>
      </label>
      <label>Minimum deposit ({view.chain})
        <input inputMode="decimal" value={draft.minimumText} onChange={(event) => onChange({ minimumText: event.target.value })} placeholder={formatChainAmount(view.chain, view.minimumMinor)} />
        <small>Smallest accepted deposit, in {view.chain}. Customers see the same value.</small>
      </label>
      <label>Confirmations required
        <input inputMode="numeric" value={draft.confirmations} onChange={(event) => onChange({ confirmations: event.target.value })} />
        <small>How many blocks must confirm a payment before the desk credits it (1–100).</small>
      </label>
    </div>
  );
}

export function AdminCryptoDeposits() {
  const settingsQuery = trpc.adminOperations.cryptoDepositSettings.useQuery(undefined, { refetchOnWindowFocus: true });
  const analyticsQuery = trpc.adminOperations.cryptoDepositAnalytics.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(30_000, query.state.fetchFailureCount) });

  const [statusFilter, setStatusFilter] = useState<string>("");
  const [chainFilter, setChainFilter] = useState<string>("");
  const [flash, setFlash] = useState("");
  const queue = trpc.adminOperations.cryptoDeposits.useQuery(
    { ...(statusFilter ? { status: statusFilter as any } : {}), ...(chainFilter ? { chain: chainFilter as Chain } : {}) },
    { refetchInterval: (query) => visibilityAwareRefetchInterval(20_000, query.state.fetchFailureCount) },
  );

  const settings = settingsQuery.data as Settings | undefined;

  // --- Settings draft ---
  const [chainDrafts, setChainDrafts] = useState<Record<string, { enabled: boolean; minimumText: string; confirmations: string }>>({});
  const [usdtContract, setUsdtContract] = useState("");
  const [activeInterval, setActiveInterval] = useState("60");
  const [quietInterval, setQuietInterval] = useState("900");
  const [quietAfter, setQuietAfter] = useState("24");

  useEffect(() => {
    if (!settings) return;
    const next: Record<string, { enabled: boolean; minimumText: string; confirmations: string }> = {};
    for (const entry of settings.chains) {
      next[entry.chain] = { enabled: entry.enabled, minimumText: formatChainAmount(entry.chain, entry.minimumMinor), confirmations: String(entry.confirmations) };
    }
    setChainDrafts(next);
    setUsdtContract(settings.usdtContract);
    setActiveInterval(String(settings.watchPolicy.activeIntervalSeconds));
    setQuietInterval(String(settings.watchPolicy.quietIntervalSeconds));
    setQuietAfter(String(settings.watchPolicy.quietAfterHours));
  }, [settings]);

  const saveSettings = trpc.adminOperations.saveCryptoDepositSettings.useMutation({
    onSuccess: () => { setFlash("Crypto deposit settings saved."); void settingsQuery.refetch(); },
    onError: (error) => setFlash(error.message),
  });

  const submitSettings = () => {
    if (!settings) return;
    const chains: Record<string, { enabled: boolean; minimumMinor?: number; confirmations?: number }> = {};
    for (const entry of settings.chains) {
      const draft = chainDrafts[entry.chain];
      if (!draft) continue;
      const minimumMinor = parseChainAmount(entry.chain, draft.minimumText);
      if (minimumMinor === null || minimumMinor <= 0) return setFlash(`Enter a valid minimum ${entry.label} deposit.`);
      const confirmations = Number(draft.confirmations);
      if (!Number.isInteger(confirmations) || confirmations < 1 || confirmations > 100) return setFlash(`The ${entry.label} confirmation count must be between 1 and 100.`);
      chains[entry.chain] = { enabled: draft.enabled, minimumMinor, confirmations };
    }
    const active = Number(activeInterval);
    const quiet = Number(quietInterval);
    const after = Number(quietAfter);
    if (!Number.isInteger(active) || active < 15 || active > 86_400) return setFlash("The active poll interval must be between 15 and 86400 seconds.");
    if (!Number.isInteger(quiet) || quiet < 60 || quiet > 604_800) return setFlash("The quiet poll interval must be between 60 and 604800 seconds.");
    if (!Number.isInteger(after) || after < 1 || after > 8_760) return setFlash("The quiet window must be between 1 and 8760 hours.");
    if (quiet < active) return setFlash("The quiet poll interval must be at least the active interval.");
    setFlash("");
    saveSettings.mutate({
      chains: chains as any,
      usdtContract: usdtContract.trim(),
      watchPolicy: { activeIntervalSeconds: active, quietIntervalSeconds: quiet, quietAfterHours: after },
    });
  };

  // --- Queue ---
  const [expandedRow, setExpandedRow] = useState<number | null>(null);
  const [creditFor, setCreditFor] = useState<QueueItem | null>(null);
  const [creditAmount, setCreditAmount] = useState("");
  const [creditNote, setCreditNote] = useState("");
  const [dismissFor, setDismissFor] = useState<QueueItem | null>(null);
  const [dismissNote, setDismissNote] = useState("");

  const creditMutation = trpc.adminOperations.creditCryptoDeposit.useMutation({
    onSuccess: (result) => {
      const ledger = (result as any)?.ledgerId ? ` · ledger ${(result as any).ledgerId}` : "";
      setFlash(`Deposit credited to the customer wallet${ledger}.`);
      setCreditFor(null);
      void queue.refetch();
      void analyticsQuery.refetch();
    },
    onError: (error) => setFlash(error.message),
  });

  const dismissMutation = trpc.adminOperations.dismissCryptoDeposit.useMutation({
    onSuccess: () => {
      setFlash("Deposit dismissed and recorded on the audit trail.");
      setDismissFor(null);
      void queue.refetch();
      void analyticsQuery.refetch();
    },
    onError: (error) => setFlash(error.message),
  });

  const beginCredit = (item: QueueItem) => {
    setCreditFor(item);
    setCreditAmount(formatChainAmount(item.chain, item.amountMinor));
    setCreditNote("");
    setFlash("");
  };

  const submitCredit = (item: QueueItem) => {
    const amountMinor = parseChainAmount(item.chain, creditAmount);
    if (amountMinor === null || amountMinor <= 0) return setFlash("Enter the confirmed amount to credit.");
    if (creditNote.trim().length < 3) return setFlash("Add a short administrator note.");
    creditMutation.mutate({ depositId: item.id, amountMinor, note: creditNote.trim() });
  };

  const queueItems = (queue.data?.items ?? []) as QueueItem[];
  const analytics = analyticsQuery.data;

  const metrics = useMemo(() => {
    if (!analytics) return [];
    return [
      { key: "pending", label: "Awaiting credit", value: String(analytics.pendingCount), hint: "Detected or confirmed" },
      { key: "credited", label: "Credited (all time)", value: String(analytics.creditedCount), hint: "Ledger entries posted" },
      { key: "usd", label: "Credited value", value: `$${Number(analytics.creditedUsdMinor || 0) / 100 >= 0 ? (Number(analytics.creditedUsdMinor || 0) / 100).toLocaleString(undefined, { maximumFractionDigits: 0 }) : "0"}`, hint: "USD equivalent credited" },
    ];
  }, [analytics]);

  const exportCsv = () => {
    const rows = queueItems.map((item) => ({
      chain: item.chain,
      amount: `${formatChainAmount(item.chain, item.amountMinor)} ${item.chain}`,
      txHash: item.txHash,
      address: item.address,
      confirmations: `${item.confirmations}/${item.requiredConfirmations}`,
      status: statusLabel(item.status),
      customerName: item.customerName || "",
      customerEmail: item.customerEmail || "",
      creditedLedgerId: item.creditedLedgerId ?? "",
      detectedAt: item.detectedAt ? new Date(item.detectedAt).toISOString() : "",
      creditedAt: item.creditedAt ? new Date(item.creditedAt).toISOString() : "",
    }));
    downloadCsv(`crypto-deposits-${new Date().toISOString().slice(0, 10)}.csv`, cryptoDepositsToCsv(rows, CSV_COLUMNS));
  };

  return (
    <div className="arb-page portal-page admin-bank-deposits">
      <header className="portal-page-top">
        <div>
          <div className="eyebrow">Finance · Deposit desk</div>
          <h1>Crypto deposits</h1>
          <p>Each customer has a permanent BTC, ETH and USDT address that never expires. Detected payments appear here and are credited to the customer&apos;s wallet manually through the ledger. This console can never move customer funds out — sweeping is an offline, administrative-only operation.</p>
        </div>
        <button className="secondary-button" type="button" onClick={() => { void settingsQuery.refetch(); void queue.refetch(); void analyticsQuery.refetch(); }} disabled={settingsQuery.isFetching || queue.isFetching}>
          <RefreshCw size={14} /> Refresh
        </button>
      </header>

      {flash && <div className={`bank-admin-flash ${/saved|credited|dismissed|recorded/i.test(flash) ? "success" : "error"}`} role="status">{flash}</div>}

      <div className="bank-admin-flash" role="note">
        <ShieldCheck size={14} /> Sweeping to the treasury (BitPay) wallet is intentionally not available here. It requires the deposit seed and must be performed offline via the SSH key tooling. This web console only credits customer balances.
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
          {(analytics.chains || []).map((entry: any) => (
            <div className="bank-admin-metric" role="listitem" key={entry.chain}>
              <span>{entry.label}</span>
              <strong>{entry.pending ?? (Number(entry.detected || 0) + Number(entry.confirmed || 0))}</strong>
              <small>{entry.enabled ? "Open" : "Paused"} · {entry.credited} credited</small>
            </div>
          ))}
        </div>
      )}

      <section className="settings-card" aria-label="Crypto deposit settings">
        <div className="api-access-section-heading"><h2>Deposit settings</h2><span className="admin-live-chip"><Gauge size={13} /> Per-wallet control</span></div>
        {settingsQuery.isLoading && <div className="bank-admin-flash" role="status">Loading settings…</div>}
        {settingsQuery.isError && <div className="bank-admin-flash error" role="alert">Settings could not be loaded.</div>}
        {settings && (
          <>
            <div className="bank-admin-currency-card">
              {(settings.chains || []).map((view) => (
                <ChainSettingRow
                  key={view.chain}
                  view={view}
                  draft={chainDrafts[view.chain] ?? { enabled: view.enabled, minimumText: formatChainAmount(view.chain, view.minimumMinor), confirmations: String(view.confirmations) }}
                  onChange={(patch) => setChainDrafts((current) => ({ ...current, [view.chain]: { ...(current[view.chain] ?? { enabled: view.enabled, minimumText: formatChainAmount(view.chain, view.minimumMinor), confirmations: String(view.confirmations) }), ...patch } }))}
                />
              ))}
            </div>

            <div className="bank-admin-fields" style={{ marginTop: 12 }}>
              <label className="bank-admin-wide">Accepted USDT contract (ERC-20)
                <input className="crypto-admin-mono" value={usdtContract} onChange={(event) => setUsdtContract(event.target.value)} placeholder="0x…" />
                <small>The only token contract credited to customers. Any other ERC-20 sent to a deposit address is ignored.</small>
              </label>
              <label>Active poll interval (seconds)
                <input inputMode="numeric" value={activeInterval} onChange={(event) => setActiveInterval(event.target.value)} />
                <small>How often addresses with recent activity are checked.</small>
              </label>
              <label>Quiet poll interval (seconds)
                <input inputMode="numeric" value={quietInterval} onChange={(event) => setQuietInterval(event.target.value)} />
                <small>How often older, inactive addresses are checked to stay within API limits.</small>
              </label>
              <label>Quiet after (hours)
                <input inputMode="numeric" value={quietAfter} onChange={(event) => setQuietAfter(event.target.value)} />
                <small>How long an address counts as active after its last payment.</small>
              </label>
            </div>

            <div className="bank-admin-actions">
              <button className="primary-button" type="button" disabled={saveSettings.isPending} onClick={submitSettings}>
                <Check size={14} /> {saveSettings.isPending ? "Saving…" : "Save settings"}
              </button>
            </div>
          </>
        )}
      </section>

      <section className="settings-card" aria-label="Deposit review queue">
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
              <span className="sr-only">Filter by asset</span>
              <select value={chainFilter} onChange={(event) => setChainFilter(event.target.value)}>
                <option value="">All assets</option>
                {CHAINS.map((entry) => <option key={entry} value={entry}>{entry}</option>)}
              </select>
            </label>
            <span className="admin-live-chip"><Clock3 size={13} /> {queueItems.length} {queueItems.length === 1 ? "deposit" : "deposits"}</span>
            <button className="bank-deposit-export" type="button" disabled={!queueItems.length} onClick={exportCsv}><Download size={13} /> Export CSV</button>
          </div>
        </div>

        <div className="crypto-sweep-status" role="note">
          <ShieldCheck size={14} />
          <span>Sweep status: treasury sweeping (BitPay) is an offline-only operation. This console never sweeps, sends, or broadcasts — it only credits customer balances through the ledger.</span>
        </div>

        {queue.isLoading && <div role="status">Loading deposit queue…</div>}
        {queue.isError && <div className="admin-ops-empty error" role="alert">The deposit queue could not be read. {queue.error.message}</div>}
        {!queue.isLoading && !queue.isError && queueItems.length === 0 && <div className="empty-records">No crypto deposits match this filter.</div>}

        {queueItems.length > 0 && (
          <div className="admin-ops-table-wrap">
            <table className="admin-ops-table">
              <thead>
                <tr><th>Customer</th><th>Amount</th><th>Transaction</th><th>Status</th><th aria-label="Actions" /></tr>
              </thead>
              <tbody>
                {queueItems.map((item) => {
                  const open = item.status === "detected" || item.status === "confirmed";
                  const expanded = expandedRow === item.id;
                  const pct = item.requiredConfirmations > 0 ? Math.min(100, Math.round((item.confirmations / item.requiredConfirmations) * 100)) : 0;
                  return (
                    <Fragment key={item.id}>
                      <tr>
                        <td>
                          <strong>{item.customerName || item.customerEmail || `Customer ${item.userId}`}</strong>
                          <small>{item.customerEmail || `ID ${item.userId}`}</small>
                          <small>{item.detectedAt ? new Date(item.detectedAt).toLocaleString() : ""}</small>
                        </td>
                        <td>
                          <strong>{formatChainAmount(item.chain, item.amountMinor)} {item.chain}</strong>
                          <span className="crypto-asset-chip">{item.chain}</span>
                          <small className="crypto-admin-mono">{shorten(item.address, 12, 8)}</small>
                        </td>
                        <td>
                          <a className="crypto-tx-link" href={cryptoDepositExplorerUrl(item.chain, item.txHash)} target="_blank" rel="noopener noreferrer">
                            <ExternalLink size={12} /> {shorten(item.txHash, 12, 8)}
                          </a>
                          <small>Confirmations {item.confirmations}/{item.requiredConfirmations}{item.logIndex ? ` · log ${item.logIndex}` : ""}</small>
                          <div
                            className="crypto-confirm-progress"
                            role="progressbar"
                            aria-valuenow={item.confirmations}
                            aria-valuemin={0}
                            aria-valuemax={item.requiredConfirmations}
                            aria-label={`Confirmations for deposit ${item.id}: ${item.confirmations} of ${item.requiredConfirmations}`}
                          >
                            <span className="crypto-confirm-progress-fill" style={{ width: pct + "%" }} />
                          </div>
                        </td>
                        <td>
                          <span className={`bank-deposit-status crypto-status-${item.status}`}>{statusLabel(item.status)}</span>
                          <span className="crypto-settlement-chip">{item.creditedLedgerId ? `Ledger credited ${item.creditedLedgerId}` : "Awaiting credit"}</span>
                          {item.creditedLedgerId && <small>Ledger: {item.creditedLedgerId}</small>}
                          {item.note && <small>{item.note}</small>}
                        </td>
                        <td>
                          <div className="admin-withdrawal-pin-row-actions">
                            {open ? (
                              <>
                                <button className="secondary-button" type="button" onClick={() => beginCredit(item)}><CheckCircle2 size={13} /> Credit</button>
                                <button className="secondary-button admin-withdrawal-pin-reset" type="button" onClick={() => { setDismissFor(item); setDismissNote(""); }}><XCircle size={13} /> Dismiss</button>
                              </>
                            ) : (
                              <span className="admin-live-chip"><ShieldCheck size={13} /> Closed</span>
                            )}
                            <button className="secondary-button" type="button" onClick={() => setExpandedRow(expanded ? null : item.id)}><History size={13} /> {expanded ? "Hide" : "Trail"}</button>
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <tr>
                          <td colSpan={5}><DepositTimeline depositId={item.id} /></td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {creditFor && (
          <div className="bank-admin-currency-card" role="dialog" aria-label={`Credit deposit ${creditFor.id}`}>
            <div className="bank-admin-currency-head">
              <h3>Credit · {formatChainAmount(creditFor.chain, creditFor.amountMinor)} {creditFor.chain}</h3>
              <span className="bank-admin-chip default">{creditFor.customerName || `Customer ${creditFor.userId}`}</span>
            </div>
            <p className="admin-ops-note" role="note"><Coins size={14} /> Crediting writes one immutable ledger entry classified as a qualifying deposit and notifies the customer. This is the only way a crypto payment reaches a wallet balance.</p>
            <div className="bank-admin-fields">
              <label>Confirmed amount ({creditFor.chain})
                <input inputMode="decimal" value={creditAmount} onChange={(event) => setCreditAmount(event.target.value)} />
                <small>Defaults to the detected amount. Reconcile a short or over payment here.</small>
              </label>
              <label className="bank-admin-wide">Administrator note
                <textarea rows={2} value={creditNote} onChange={(event) => setCreditNote(event.target.value)} placeholder="Why this deposit was credited (kept on the record)." />
              </label>
            </div>
            <div className="bank-admin-actions">
              <button className="primary-button" type="button" disabled={creditMutation.isPending} onClick={() => submitCredit(creditFor)}>
                <Check size={14} /> {creditMutation.isPending ? "Crediting…" : "Credit wallet"}
              </button>
              <button className="secondary-button" type="button" disabled={creditMutation.isPending} onClick={() => setCreditFor(null)}>Cancel</button>
            </div>
          </div>
        )}

        {dismissFor && (
          <div className="bank-admin-currency-card" role="dialog" aria-label={`Dismiss deposit ${dismissFor.id}`}>
            <div className="bank-admin-currency-head">
              <h3>Dismiss · {formatChainAmount(dismissFor.chain, dismissFor.amountMinor)} {dismissFor.chain}</h3>
              <span className="bank-admin-chip disabled">No credit</span>
            </div>
            <div className="bank-admin-fields">
              <label className="bank-admin-wide">Reason
                <textarea rows={2} value={dismissNote} onChange={(event) => setDismissNote(event.target.value)} placeholder="Why this deposit is not being credited." />
              </label>
            </div>
            <div className="bank-admin-actions">
              <button className="primary-button" type="button" disabled={dismissMutation.isPending || dismissNote.trim().length < 3} onClick={() => dismissMutation.mutate({ depositId: dismissFor.id, note: dismissNote.trim() })}>
                <Check size={14} /> {dismissMutation.isPending ? "Saving…" : "Dismiss deposit"}
              </button>
              <button className="secondary-button" type="button" disabled={dismissMutation.isPending} onClick={() => setDismissFor(null)}>Cancel</button>
            </div>
          </div>
        )}

        <p className="admin-ops-note" role="note"><KeyRound size={14} /> A credited deposit writes one immutable ledger entry and notifies the customer. Dismissals never move funds. The deposit seed and sweep process are never present in this console.</p>
      </section>

      <p className="admin-policy-note" role="note"><AlertTriangle size={14} /> Every value on this page is stored server-side and takes precedence over the built-in defaults. Customers see their permanent addresses and the minimum/confirmations you set here in the Crypto deposits section of their portal.</p>
    </div>
  );
}

export default AdminCryptoDeposits;
