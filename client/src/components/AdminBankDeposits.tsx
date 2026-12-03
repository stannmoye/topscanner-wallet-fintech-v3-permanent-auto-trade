import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  Banknote,
  Check,
  CheckCircle2,
  Clock3,
  Copy as CopyIcon,
  Gauge,
  Layers3,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  XCircle,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { BANK_DEPOSIT_CURRENCIES, type BankDepositCurrency } from "@shared/bank-deposits";
import "../bank-deposits.css";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";

/**
 * Administrator console for bank-transfer deposits (USD / EUR / GBP).
 *
 * Two jobs in one surface:
 *  1. Edit the banking details, sending instructions, limits, per-customer
 *     velocity caps, quick-amount presets and per-currency availability the
 *     customer actually sees. Every value is stored server-side; nothing here
 *     is hard-coded.
 *  2. Review the deposit queue: match a customer's bank transfer against the
 *     platform's receiving account and either mark it processing, credit the
 *     customer's wallet through the ledger, or decline it. The credit itself is
 *     always performed by the authoritative ledger path on the server.
 */

const CURRENCIES = BANK_DEPOSIT_CURRENCIES;
type Currency = BankDepositCurrency;

type DetailsShape = {
  accountName: string;
  bankName: string;
  bankCountry: string;
  bankAddress: string;
  accountNumber: string;
  iban: string;
  swiftBic: string;
  routingNumber: string;
  sortCode: string;
  network: string;
  instructions: string[];
  notes: string[];
};

type CurrencySettings = {
  currency: Currency;
  details: DetailsShape;
  limits: { minimumMinor: number; maximumMinor: number };
  customized: boolean;
  availability: { enabled: boolean; note: string };
  velocity: { dailyMinor: number; monthlyMinor: number };
  presets: number[];
};

type CurrencyDraft = {
  accountName: string;
  bankName: string;
  bankCountry: string;
  bankAddress: string;
  accountNumber: string;
  iban: string;
  swiftBic: string;
  routingNumber: string;
  sortCode: string;
  network: string;
  instructionsText: string;
  notesText: string;
  minimumMajor: string;
  maximumMajor: string;
  dailyMajor: string;
  monthlyMajor: string;
  presetsText: string;
  enabled: boolean;
  unavailableNote: string;
};

type QueueItem = {
  id: number;
  userId: number;
  currency: string;
  amountMinor: number;
  depositReference: string;
  customerReference: string;
  senderName: string | null;
  proofNote: string | null;
  status: string;
  externalReference: string | null;
  resolutionNote: string | null;
  createdAt: string | null;
  customerName: string | null;
  customerEmail: string | null;
  duplicateReference: boolean;
  possibleDuplicateAmount: boolean;
  overdue: boolean;
};

const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "submitted", label: "Awaiting review" },
  { value: "processing", label: "Processing" },
  { value: "credited", label: "Credited" },
  { value: "declined", label: "Declined" },
  { value: "cancelled", label: "Cancelled" },
] as const;

function parseMajor(raw: string, scale = 2): number | null {
  const value = raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length > scale) return null;
  try {
    const factor = 10n ** BigInt(scale);
    const minor = BigInt(whole) * factor + BigInt((fraction + "0".repeat(scale)).slice(0, scale) || "0");
    return minor > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(minor);
  } catch {
    return null;
  }
}

function majorFromMinor(minor: number, scale = 2): string {
  return (Number(minor || 0) / 10 ** scale).toFixed(scale);
}

function formatAmount(amountMinor: number, currency: string, scale = 2): string {
  return `${currency} ${new Intl.NumberFormat("en-US", { minimumFractionDigits: scale, maximumFractionDigits: scale }).format(Number(amountMinor || 0) / 10 ** scale)}`;
}

function statusLabel(status: string): string {
  switch (status) {
    case "submitted": return "Awaiting review";
    case "processing": return "Processing";
    case "credited": return "Credited";
    case "declined": return "Declined";
    case "cancelled": return "Cancelled";
    default: return status;
  }
}

function buildDraft(settings: CurrencySettings): CurrencyDraft {
  return {
    accountName: settings.details.accountName,
    bankName: settings.details.bankName,
    bankCountry: settings.details.bankCountry,
    bankAddress: settings.details.bankAddress,
    accountNumber: settings.details.accountNumber,
    iban: settings.details.iban,
    swiftBic: settings.details.swiftBic,
    routingNumber: settings.details.routingNumber,
    sortCode: settings.details.sortCode,
    network: settings.details.network,
    instructionsText: settings.details.instructions.join("\n"),
    notesText: settings.details.notes.join("\n"),
    minimumMajor: majorFromMinor(settings.limits.minimumMinor),
    maximumMajor: majorFromMinor(settings.limits.maximumMinor),
    dailyMajor: majorFromMinor(settings.velocity.dailyMinor),
    monthlyMajor: majorFromMinor(settings.velocity.monthlyMinor),
    presetsText: settings.presets.map((preset) => majorFromMinor(preset)).join(", "),
    enabled: settings.availability.enabled,
    unavailableNote: settings.availability.note,
  };
}

function splitLines(value: string): string[] {
  return value.split("\n").map((line) => line.trim()).filter(Boolean);
}

function CurrencyEditor({ settings, onSaved }: { settings: CurrencySettings; onSaved: (message: string) => void }) {
  const [draft, setDraft] = useState<CurrencyDraft>(() => buildDraft(settings));
  const [error, setError] = useState("");

  // Re-sync the draft when the server data changes (e.g. after a save round-trip
  // or when another administrator edits concurrently).
  useEffect(() => { setDraft(buildDraft(settings)); setError(""); }, [
    settings.currency,
    settings.customized,
    settings.limits.minimumMinor,
    settings.limits.maximumMinor,
    settings.velocity.dailyMinor,
    settings.velocity.monthlyMinor,
    settings.availability.enabled,
    settings.availability.note,
    settings.presets.join(","),
  ]);

  const save = trpc.adminOperations.saveBankDepositSettings.useMutation({
    onSuccess: () => { setError(""); onSaved(`${settings.currency} banking details saved.`); },
    onError: (mutationError) => setError(mutationError.message),
  });

  const update = (patch: Partial<CurrencyDraft>) => setDraft((current) => ({ ...current, ...patch }));

  const submit = () => {
    const minimumMinor = parseMajor(draft.minimumMajor);
    const maximumMinor = parseMajor(draft.maximumMajor);
    const dailyMinor = parseMajor(draft.dailyMajor) ?? 0;
    const monthlyMinor = parseMajor(draft.monthlyMajor) ?? 0;
    if (minimumMinor === null || minimumMinor <= 0) return setError("Enter a positive minimum deposit.");
    if (maximumMinor === null || maximumMinor < minimumMinor) return setError("The maximum deposit must be at least the minimum deposit.");
    if (monthlyMinor < dailyMinor) return setError("The monthly cap must be at least the daily cap.");
    const presets = draft.presetsText.split(",").map((value) => parseMajor(value)).filter((value): value is number => value !== null && value > 0).slice(0, 8);
    setError("");
    save.mutate({
      currency: settings.currency,
      details: {
        accountName: draft.accountName,
        bankName: draft.bankName,
        bankCountry: draft.bankCountry,
        bankAddress: draft.bankAddress,
        accountNumber: draft.accountNumber,
        iban: draft.iban,
        swiftBic: draft.swiftBic,
        routingNumber: draft.routingNumber,
        sortCode: draft.sortCode,
        network: draft.network,
        instructions: splitLines(draft.instructionsText),
        notes: splitLines(draft.notesText),
      },
      limits: { minimumMinor, maximumMinor },
      availability: { enabled: draft.enabled, note: draft.unavailableNote },
      velocity: { dailyMinor, monthlyMinor },
      presets,
    });
  };

  return (
    <section className="bank-admin-currency-card" aria-label={`${settings.currency} deposit settings`}>
      <div className="bank-admin-currency-head">
        <h3>{settings.currency} banking details</h3>
        <span className={`bank-admin-chip ${!draft.enabled ? "disabled" : settings.customized ? "customized" : "default"}`}>
          {!draft.enabled ? <><XCircle size={12} /> Disabled</> : settings.customized ? <><BadgeCheck size={12} /> Customised</> : <><Layers3 size={12} /> Defaults</>}
        </span>
      </div>

      <div className="bank-admin-fields">
        <label className="bank-admin-wide">Account / beneficiary name<input value={draft.accountName} onChange={(event) => update({ accountName: event.target.value })} /></label>
        <label>Bank name<input value={draft.bankName} onChange={(event) => update({ bankName: event.target.value })} /></label>
        <label>Bank country<input value={draft.bankCountry} onChange={(event) => update({ bankCountry: event.target.value })} /></label>
        <label className="bank-admin-wide">Bank address<input value={draft.bankAddress} onChange={(event) => update({ bankAddress: event.target.value })} /></label>
        <label>Account number<input value={draft.accountNumber} onChange={(event) => update({ accountNumber: event.target.value })} /></label>
        <label>IBAN<input value={draft.iban} onChange={(event) => update({ iban: event.target.value })} /></label>
        <label>Routing / ABA number<input value={draft.routingNumber} onChange={(event) => update({ routingNumber: event.target.value })} /></label>
        <label>Sort code<input value={draft.sortCode} onChange={(event) => update({ sortCode: event.target.value })} /></label>
        <label>SWIFT / BIC<input value={draft.swiftBic} onChange={(event) => update({ swiftBic: event.target.value })} /></label>
        <label>Clearing network<input value={draft.network} onChange={(event) => update({ network: event.target.value })} /></label>
      </div>

      <div className="bank-admin-fields">
        <label className="bank-admin-wide">Sending instructions (one per line)
          <textarea rows={5} value={draft.instructionsText} onChange={(event) => update({ instructionsText: event.target.value })} />
        </label>
        <label className="bank-admin-wide">Caution notes (one per line)
          <textarea rows={3} value={draft.notesText} onChange={(event) => update({ notesText: event.target.value })} />
        </label>
      </div>

      <div className="bank-admin-fields">
        <label>Minimum deposit ({settings.currency})<input inputMode="decimal" value={draft.minimumMajor} onChange={(event) => update({ minimumMajor: event.target.value })} /></label>
        <label>Maximum deposit ({settings.currency})<input inputMode="decimal" value={draft.maximumMajor} onChange={(event) => update({ maximumMajor: event.target.value })} /></label>
        <label>Daily velocity cap (0 = unlimited)<input inputMode="decimal" value={draft.dailyMajor} onChange={(event) => update({ dailyMajor: event.target.value })} /></label>
        <label>Monthly velocity cap (0 = unlimited)<input inputMode="decimal" value={draft.monthlyMajor} onChange={(event) => update({ monthlyMajor: event.target.value })} /></label>
        <label className="bank-admin-wide">Quick-amount presets ({settings.currency}, comma-separated)
          <input value={draft.presetsText} onChange={(event) => update({ presetsText: event.target.value })} placeholder="e.g. 100, 500, 1000, 5000" />
        </label>
        <label className="bank-admin-wide">Availability for {settings.currency} customers
          <div className="bank-admin-toggle">
            <button type="button" className={draft.enabled ? "enabled" : ""} aria-pressed={draft.enabled} onClick={() => update({ enabled: !draft.enabled })}>
              {draft.enabled ? <ToggleRight size={22} /> : <ToggleLeft size={22} />} {draft.enabled ? "Deposits open" : "Deposits paused"}
            </button>
          </div>
        </label>
        <label className="bank-admin-wide">Unavailable message (shown when paused)
          <input value={draft.unavailableNote} onChange={(event) => update({ unavailableNote: event.target.value })} placeholder="e.g. EUR transfers are paused for scheduled maintenance." />
        </label>
      </div>

      {error && <div className="bank-admin-flash error" role="alert">{error}</div>}
      <div className="bank-admin-actions">
        <button className="primary-button" type="button" disabled={save.isPending} onClick={submit}>
          <Check size={14} /> {save.isPending ? "Saving…" : `Save ${settings.currency}`}
        </button>
        <button className="secondary-button" type="button" disabled={save.isPending} onClick={() => { setDraft(buildDraft(settings)); setError(""); }}>
          <RotateCcw size={14} /> Reset to server value
        </button>
      </div>
    </section>
  );
}

export function AdminBankDeposits() {
  const utils = trpc.useUtils();
  const settingsQuery = trpc.adminOperations.bankDepositSettings.useQuery(undefined, { refetchOnWindowFocus: true });
  const analyticsQuery = trpc.adminOperations.bankDepositAnalytics.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(30_000, query.state.fetchFailureCount) });

  const [statusFilter, setStatusFilter] = useState<string>("");
  const [flash, setFlash] = useState("");
  const queue = trpc.adminOperations.bankDeposits.useQuery(
    statusFilter ? { status: statusFilter as "submitted" | "processing" | "credited" | "declined" | "cancelled" } : {},
    { refetchInterval: (query) => visibilityAwareRefetchInterval(20_000, query.state.fetchFailureCount) },
  );

  const [validityDaysText, setValidityDaysText] = useState("");
  const [slaHoursText, setSlaHoursText] = useState("");
  useEffect(() => {
    if (settingsQuery.data) {
      setValidityDaysText(String(settingsQuery.data.referenceValidityDays));
      setSlaHoursText(String(settingsQuery.data.slaHours));
    }
  }, [settingsQuery.data?.referenceValidityDays, settingsQuery.data?.slaHours]);

  const saveSla = trpc.adminOperations.saveBankDepositSla.useMutation({ onError: (mutationError) => setFlash(mutationError.message) });
  const saveCurrency = trpc.adminOperations.saveBankDepositSettings.useMutation();

  const savePolicy = async () => {
    const hours = Number(slaHoursText);
    const days = Number(validityDaysText);
    const base = settingsQuery.data?.currencies?.[0];
    if (!base) return setFlash("Deposit settings are still loading.");
    if (!Number.isInteger(hours) || hours < 1 || hours > 720) return setFlash("The review SLA must be between 1 and 720 hours.");
    if (!Number.isInteger(days) || days < 1 || days > 3650) return setFlash("Reference validity must be between 1 and 3650 days.");
    try {
      await saveSla.mutateAsync({ hours });
      await saveCurrency.mutateAsync({
        currency: base.currency,
        details: base.details,
        limits: base.limits,
        referenceValidityDays: days,
      });
      setFlash("Deposit policy saved.");
      void settingsQuery.refetch();
    } catch (mutationError) {
      setFlash(mutationError instanceof Error ? mutationError.message : "The deposit policy could not be saved.");
    }
  };

  const currencies = useMemo(() => (settingsQuery.data?.currencies ?? []) as CurrencySettings[], [settingsQuery.data]);

  const analytics = analyticsQuery.data;
  const metrics = useMemo(() => {
    if (!analytics) return [];
    return [
      { key: "pending", label: "Awaiting review", value: String(analytics.pendingCount), hint: `≈ $${Number(analytics.pendingUsdTotal || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })} pending` },
      { key: "overdue", label: `Overdue (> ${analytics.slaHours}h)`, value: String(analytics.overdueCount), hint: "Past the review SLA" },
      { key: "credited", label: "Credited (all time)", value: `$${Number(analytics.creditedUsdTotal || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`, hint: "USD equivalent credited" },
    ];
  }, [analytics]);

  // --- Review queue ---
  const [openRow, setOpenRow] = useState<number | null>(null);
  const [rowAction, setRowAction] = useState<"processing" | "credited" | "declined">("credited");
  const [rowAmount, setRowAmount] = useState("");
  const [rowExternal, setRowExternal] = useState("");
  const [rowNote, setRowNote] = useState("");

  const resolve = trpc.adminOperations.resolveBankDeposit.useMutation({
    onSuccess: (result) => {
      setFlash(`Deposit ${result.deposit.depositReference} marked ${statusLabel(result.deposit.status).toLowerCase()}${result.ledgerId ? ` · ledger ${result.ledgerId}` : ""}.`);
      setOpenRow(null);
      setRowAmount("");
      setRowExternal("");
      setRowNote("");
      void queue.refetch();
      void analyticsQuery.refetch();
    },
    onError: (mutationError) => setFlash(mutationError.message),
  });

  const beginResolve = (item: QueueItem, action: "processing" | "credited" | "declined") => {
    setOpenRow(item.id);
    setRowAction(action);
    setRowAmount(majorFromMinor(item.amountMinor));
    setRowExternal(item.externalReference ?? "");
    setRowNote("");
    setFlash("");
  };

  const submitResolve = (item: QueueItem) => {
    const amountMinor = parseMajor(rowAmount);
    if (rowAction === "credited" && (amountMinor === null || amountMinor <= 0)) return setFlash("Enter the confirmed amount to credit.");
    resolve.mutate({
      depositId: item.id,
      action: rowAction,
      amountMinor: rowAction === "credited" ? amountMinor ?? undefined : undefined,
      externalReference: rowExternal.trim() || undefined,
      note: rowNote.trim() || (rowAction === "credited" ? "Bank transfer confirmed and credited." : rowAction === "declined" ? "Bank transfer not received." : "Marked processing."),
    });
  };

  const queueItems = (queue.data?.items ?? []) as QueueItem[];

  return (
    <div className="arb-page portal-page admin-bank-deposits">
      <header className="portal-page-top">
        <div>
          <div className="eyebrow">Finance · Deposit desk</div>
          <h1>Bank-transfer deposits</h1>
          <p>Publish the receiving bank account and payment instructions each currency shows its customers, and review the pending deposit queue. Confirmed transfers are credited to the customer&apos;s wallet only through the ledger on the server.</p>
        </div>
        <button className="secondary-button" type="button" onClick={() => { void settingsQuery.refetch(); void queue.refetch(); void analyticsQuery.refetch(); }} disabled={settingsQuery.isFetching || queue.isFetching}>
          <RefreshCw size={14} /> Refresh
        </button>
      </header>

      {flash && <div className={`bank-admin-flash ${/saved|marked|credited|processing/i.test(flash) ? "success" : "error"}`} role="status">{flash}</div>}

      {analytics && (
        <div className="bank-admin-metrics" role="list">
          {metrics.map((metric) => (
            <div className="bank-admin-metric" role="listitem" key={metric.key}>
              <span>{metric.label}</span>
              <strong>{metric.value}</strong>
              <small>{metric.hint}</small>
            </div>
          ))}
        </div>
      )}

      <section className="settings-card" aria-label="Deposit policy">
        <div className="api-access-section-heading"><h2>Deposit policy</h2><span className="admin-live-chip"><Gauge size={13} /> Reference rotation &amp; review SLA</span></div>
        <div className="form-two">
          <label>Deposit reference validity (days)
            <input inputMode="numeric" value={validityDaysText} onChange={(event) => setValidityDaysText(event.target.value)} />
            <small>How long a customer&apos;s auto-generated reference is advised before rotation. Existing references still match until rotated.</small>
          </label>
          <label>Review SLA (hours)
            <input inputMode="numeric" value={slaHoursText} onChange={(event) => setSlaHoursText(event.target.value)} />
            <small>Open deposits older than this are flagged overdue in the queue and counted on the dashboard.</small>
          </label>
        </div>
        <div className="bank-admin-actions">
          <button className="primary-button" type="button" disabled={saveSla.isPending || saveCurrency.isPending} onClick={() => void savePolicy()}>
            <Check size={14} /> {saveSla.isPending || saveCurrency.isPending ? "Saving…" : "Save policy"}
          </button>
        </div>
      </section>

      <div className="bank-admin-grid">
        {settingsQuery.isLoading && <div className="bank-admin-flash" role="status">Loading currency settings…</div>}
        {settingsQuery.isError && <div className="bank-admin-flash error" role="alert">Deposit settings could not be loaded. {settingsQuery.error.message}</div>}
        {currencies.map((currency) => (
          <CurrencyEditor key={currency.currency} settings={currency} onSaved={(message) => { setFlash(message); void settingsQuery.refetch(); }} />
        ))}
      </div>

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
            <span className="admin-live-chip"><Clock3 size={13} /> {queueItems.length} {queueItems.length === 1 ? "deposit" : "deposits"}</span>
          </div>
        </div>

        {queue.isLoading && <div role="status">Loading deposit queue…</div>}
        {queue.isError && <div className="admin-ops-empty error" role="alert">The deposit queue could not be read. {queue.error.message}</div>}
        {!queue.isLoading && !queue.isError && queueItems.length === 0 && <div className="empty-records">No deposits match this filter.</div>}

        {queueItems.length > 0 && (
          <div className="admin-ops-table-wrap">
            <table className="admin-ops-table">
              <thead>
                <tr><th>Customer</th><th>Amount</th><th>Bank reference</th><th>Status</th><th aria-label="Actions" /></tr>
              </thead>
              <tbody>
                {queueItems.map((item) => {
                  const open = item.status === "submitted" || item.status === "processing";
                  return (
                    <tr key={item.id}>
                      <td>
                        <strong>{item.customerName || item.customerEmail || `Customer ${item.userId}`}</strong>
                        <small>{item.customerEmail || `ID ${item.userId}`}</small>
                        <small>{item.createdAt ? new Date(item.createdAt).toLocaleString() : ""}</small>
                      </td>
                      <td>
                        <strong>{formatAmount(item.amountMinor, item.currency)}</strong>
                        {item.senderName && <small>Sender: {item.senderName}</small>}
                        {item.possibleDuplicateAmount && <span className="bank-admin-flag"><CopyIcon size={11} /> same amount open</span>}
                      </td>
                      <td>
                        <code>{item.customerReference}</code>
                        {item.duplicateReference && <span className="bank-admin-flag"><CopyIcon size={11} /> reused</span>}
                        {item.overdue && <span className="bank-admin-flag danger"><AlertTriangle size={11} /> overdue</span>}
                        {item.proofNote && <small>{item.proofNote}</small>}
                      </td>
                      <td>
                        <span className={`bank-deposit-status bank-deposit-status-${item.status}`}>{statusLabel(item.status)}</span>
                        {item.externalReference && <small>Bank ref: {item.externalReference}</small>}
                        {item.resolutionNote && <small>{item.resolutionNote}</small>}
                      </td>
                      <td>
                        {open ? (
                          <div className="admin-withdrawal-pin-row-actions">
                            <button className="secondary-button" type="button" onClick={() => beginResolve(item, "processing")}>Processing</button>
                            <button className="secondary-button" type="button" onClick={() => beginResolve(item, "credited")}><CheckCircle2 size={13} /> Credit</button>
                            <button className="secondary-button admin-withdrawal-pin-reset" type="button" onClick={() => beginResolve(item, "declined")}><XCircle size={13} /> Decline</button>
                          </div>
                        ) : (
                          <span className="admin-live-chip"><ShieldCheck size={13} /> Closed</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {openRow !== null && (() => {
          const item = queueItems.find((entry) => entry.id === openRow);
          if (!item) return null;
          return (
            <div className="bank-admin-currency-card" role="dialog" aria-label={`Resolve deposit ${item.depositReference}`}>
              <div className="bank-admin-currency-head">
                <h3>{rowAction === "credited" ? "Credit" : rowAction === "declined" ? "Decline" : "Mark processing"} · {item.depositReference}</h3>
                <span className="bank-admin-chip default">{formatAmount(item.amountMinor, item.currency)}</span>
              </div>
              <div className="bank-admin-fields">
                {rowAction === "credited" && (
                  <label>Confirmed amount ({item.currency})
                    <input inputMode="decimal" value={rowAmount} onChange={(event) => setRowAmount(event.target.value)} />
                    <small>Defaults to the requested amount. Reconcile a short or over payment here — the wallet is credited this amount through the ledger.</small>
                  </label>
                )}
                <label>Bank reconciliation reference (optional)
                  <input value={rowExternal} onChange={(event) => setRowExternal(event.target.value)} placeholder="The bank's own transaction id, if different" />
                </label>
                <label className="bank-admin-wide">Administrator note
                  <textarea rows={2} value={rowNote} onChange={(event) => setRowNote(event.target.value)} placeholder="Why this decision was made (kept on the record and shown to the customer)." />
                </label>
              </div>
              <div className="bank-admin-actions">
                <button className="primary-button" type="button" disabled={resolve.isPending} onClick={() => submitResolve(item)}>
                  <Check size={14} /> {resolve.isPending ? "Saving…" : rowAction === "credited" ? "Credit wallet" : rowAction === "declined" ? "Decline deposit" : "Mark processing"}
                </button>
                <button className="secondary-button" type="button" disabled={resolve.isPending} onClick={() => setOpenRow(null)}>Cancel</button>
              </div>
            </div>
          );
        })()}

        <p className="admin-ops-note" role="note"><ShieldCheck size={14} /> A credited deposit writes one immutable ledger entry (classified as a qualifying deposit) and notifies the customer. Declines never move funds.</p>
      </section>

      <p className="admin-policy-note" role="note"><Banknote size={14} /> Every value on this page is stored server-side and takes precedence over the built-in defaults. Customers see the receiving account, instructions and their unique auto-generated reference in the Deposit section of their portal.</p>
    </div>
  );
}

export default AdminBankDeposits;
