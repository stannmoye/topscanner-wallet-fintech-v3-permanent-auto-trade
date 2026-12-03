import { Fragment, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BadgeCheck,
  Banknote,
  Check,
  CheckCircle2,
  Clock3,
  Copy as CopyIcon,
  Download,
  Flag,
  Gauge,
  History,
  Layers3,
  Paperclip,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ToggleLeft,
  ToggleRight,
  UserCheck,
  XCircle,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import { BANK_DEPOSIT_CURRENCIES, BANK_DEPOSIT_EVENT_LABELS, bankDepositsToCsv, type BankDepositCurrency, type CsvColumn } from "@shared/bank-deposits";
import "../bank-deposits.css";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";

/**
 * Administrator console for bank-transfer deposits (USD / EUR / GBP).
 *
 * Three jobs in one surface:
 *  1. Edit the banking details, sending instructions, limits, per-customer
 *     velocity caps, quick-amount presets and per-currency availability the
 *     customer actually sees. Every value is stored server-side; nothing here
 *     is hard-coded.
 *  2. Set the deposit policy: review SLA, auto-expiry window, reference
 *     validity and the per-currency maker–checker approval thresholds.
 *  3. Review the deposit queue against the platform's receiving account: view a
 *     customer's proof of payment, work a reported discrepancy, read the audit
 *     trail, and either mark a deposit processing, credit it through the
 *     ledger (or hold it for a second administrator), or decline it. The credit
 *     itself is always performed by the authoritative ledger path on the server.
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
  approvalThresholdMinor: number;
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
  proofStorageKey: string | null;
  proofFileName: string | null;
  proofUploadedAt: string | null;
  disputed: boolean;
  disputeNote: string | null;
  approvalRequestedBy: number | null;
  status: string;
  externalReference: string | null;
  resolutionNote: string | null;
  createdAt: string | null;
  resolvedAt: string | null;
  customerName: string | null;
  customerEmail: string | null;
  duplicateReference: boolean;
  possibleDuplicateAmount: boolean;
  overdue: boolean;
  hasProof: boolean;
  requiresSecondApproval: boolean;
};

type ResolveAction = "processing" | "credited" | "declined" | "approved" | "rejected";
type QueueStatus = "submitted" | "processing" | "awaiting_approval" | "credited" | "declined" | "cancelled";

const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "submitted", label: "Awaiting review" },
  { value: "processing", label: "Processing" },
  { value: "awaiting_approval", label: "Awaiting 2nd approval" },
  { value: "credited", label: "Credited" },
  { value: "declined", label: "Declined" },
  { value: "cancelled", label: "Cancelled" },
] as const;

const CSV_COLUMNS: CsvColumn[] = [
  { key: "depositReference", label: "Deposit reference" },
  { key: "currency", label: "Currency" },
  { key: "amount", label: "Amount" },
  { key: "customerReference", label: "Customer bank reference" },
  { key: "senderName", label: "Sender name" },
  { key: "status", label: "Status" },
  { key: "customerName", label: "Customer" },
  { key: "customerEmail", label: "Customer email" },
  { key: "hasProof", label: "Proof attached" },
  { key: "disputed", label: "Discrepancy" },
  { key: "externalReference", label: "Bank reconciliation ref" },
  { key: "createdAt", label: "Recorded at" },
  { key: "resolvedAt", label: "Resolved at" },
];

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
    case "awaiting_approval": return "Awaiting 2nd approval";
    case "credited": return "Credited";
    case "declined": return "Declined";
    case "cancelled": return "Cancelled";
    default: return status;
  }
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

/** Lazy per-deposit audit trail, loaded only for the expanded row. */
function DepositTimeline({ depositId }: { depositId: number }) {
  const events = trpc.adminOperations.bankDepositEvents.useQuery({ depositId });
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
            <strong>{BANK_DEPOSIT_EVENT_LABELS[event.event] || event.event}</strong>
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
  const settingsQuery = trpc.adminOperations.bankDepositSettings.useQuery(undefined, { refetchOnWindowFocus: true });
  const analyticsQuery = trpc.adminOperations.bankDepositAnalytics.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(30_000, query.state.fetchFailureCount) });

  const [statusFilter, setStatusFilter] = useState<string>("");
  const [flash, setFlash] = useState("");
  const queue = trpc.adminOperations.bankDeposits.useQuery(
    statusFilter ? { status: statusFilter as QueueStatus } : {},
    { refetchInterval: (query) => visibilityAwareRefetchInterval(20_000, query.state.fetchFailureCount) },
  );

  // Deposit policy draft (review SLA, expiry window, reference validity, approval thresholds).
  const [validityDaysText, setValidityDaysText] = useState("");
  const [slaHoursText, setSlaHoursText] = useState("");
  const [expiryHoursText, setExpiryHoursText] = useState("");
  const [thresholdsMajor, setThresholdsMajor] = useState<Record<Currency, string>>({ USD: "0.00", EUR: "0.00", GBP: "0.00" });
  useEffect(() => {
    if (!settingsQuery.data) return;
    setValidityDaysText(String(settingsQuery.data.referenceValidityDays));
    setSlaHoursText(String(settingsQuery.data.slaHours));
    setExpiryHoursText(String(settingsQuery.data.expiryHours));
    const next: Record<Currency, string> = { USD: "0.00", EUR: "0.00", GBP: "0.00" };
    for (const entry of settingsQuery.data.currencies as CurrencySettings[]) next[entry.currency] = majorFromMinor(entry.approvalThresholdMinor);
    setThresholdsMajor(next);
  }, [settingsQuery.data?.referenceValidityDays, settingsQuery.data?.slaHours, settingsQuery.data?.expiryHours, settingsQuery.data?.currencies]);

  const savePolicyMutation = trpc.adminOperations.saveBankDepositPolicy.useMutation({ onError: (mutationError) => setFlash(mutationError.message) });

  const savePolicy = async () => {
    const hours = Number(slaHoursText);
    const expiry = Number(expiryHoursText);
    const days = Number(validityDaysText);
    if (!Number.isInteger(hours) || hours < 1 || hours > 720) return setFlash("The review SLA must be between 1 and 720 hours.");
    if (!Number.isInteger(expiry) || expiry < 0 || expiry > 8760) return setFlash("The expiry window must be between 0 and 8760 hours (0 disables it).");
    if (!Number.isInteger(days) || days < 1 || days > 3650) return setFlash("Reference validity must be between 1 and 3650 days.");
    const approvalThresholds: Partial<Record<Currency, number>> = {};
    for (const currency of CURRENCIES) {
      const minor = parseMajor(thresholdsMajor[currency]);
      if (minor === null || minor < 0) return setFlash(`The ${currency} second-approval threshold must not be negative.`);
      approvalThresholds[currency] = minor;
    }
    try {
      await savePolicyMutation.mutateAsync({ slaHours: hours, expiryHours: expiry, referenceValidityDays: days, approvalThresholds });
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
      { key: "approval", label: "Awaiting 2nd approval", value: String(analytics.awaitingApprovalCount || 0), hint: "Held by maker–checker" },
      { key: "disputed", label: "Open discrepancies", value: String(analytics.disputedCount || 0), hint: "Customer-reported" },
      { key: "overdue", label: `Overdue (> ${analytics.slaHours}h)`, value: String(analytics.overdueCount), hint: "Past the review SLA" },
      { key: "credited", label: "Credited (all time)", value: `$${Number(analytics.creditedUsdTotal || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`, hint: "USD equivalent credited" },
    ];
  }, [analytics]);

  // --- Review queue ---
  const [openRow, setOpenRow] = useState<number | null>(null);
  const [rowAction, setRowAction] = useState<ResolveAction>("credited");
  const [rowAmount, setRowAmount] = useState("");
  const [rowExternal, setRowExternal] = useState("");
  const [rowNote, setRowNote] = useState("");
  const [expandedRow, setExpandedRow] = useState<number | null>(null);
  const [disputeForId, setDisputeForId] = useState<number | null>(null);
  const [disputeNote, setDisputeNote] = useState("");

  const resolve = trpc.adminOperations.resolveBankDeposit.useMutation({
    onSuccess: (result) => {
      const suffix = result.awaitingApproval ? " · held for a second approval" : result.ledgerId ? ` · ledger ${result.ledgerId}` : "";
      setFlash(`Deposit ${result.deposit.depositReference} marked ${statusLabel(result.deposit.status).toLowerCase()}${suffix}.`);
      setOpenRow(null);
      setRowAmount("");
      setRowExternal("");
      setRowNote("");
      void queue.refetch();
      void analyticsQuery.refetch();
    },
    onError: (mutationError) => setFlash(mutationError.message),
  });

  const resolveDispute = trpc.adminOperations.resolveBankDepositDispute.useMutation({
    onSuccess: () => {
      setFlash("Discrepancy resolved and recorded on the audit trail.");
      setDisputeForId(null);
      setDisputeNote("");
      void queue.refetch();
      void analyticsQuery.refetch();
    },
    onError: (mutationError) => setFlash(mutationError.message),
  });

  const beginResolve = (item: QueueItem, action: ResolveAction) => {
    setOpenRow(item.id);
    setRowAction(action);
    setRowAmount(majorFromMinor(item.amountMinor));
    setRowExternal(item.externalReference ?? "");
    setRowNote("");
    setFlash("");
  };

  const submitResolve = (item: QueueItem) => {
    const credits = rowAction === "credited" || rowAction === "approved";
    const amountMinor = parseMajor(rowAmount);
    if (credits && (amountMinor === null || amountMinor <= 0)) return setFlash("Enter the confirmed amount to credit.");
    resolve.mutate({
      depositId: item.id,
      action: rowAction,
      amountMinor: credits ? amountMinor ?? undefined : undefined,
      externalReference: rowExternal.trim() || undefined,
      note: rowNote.trim() || (rowAction === "declined" || rowAction === "rejected" ? "Bank transfer not received." : rowAction === "processing" ? "Marked processing." : "Bank transfer confirmed and credited."),
    });
  };

  const queueItems = (queue.data?.items ?? []) as QueueItem[];

  const exportCsv = () => {
    const rows = queueItems.map((item) => ({
      depositReference: item.depositReference,
      currency: item.currency,
      amount: formatAmount(item.amountMinor, item.currency),
      customerReference: item.customerReference,
      senderName: item.senderName || "",
      status: statusLabel(item.status),
      customerName: item.customerName || "",
      customerEmail: item.customerEmail || "",
      hasProof: item.hasProof ? "Yes" : "No",
      disputed: item.disputed ? "Yes" : "No",
      externalReference: item.externalReference || "",
      createdAt: item.createdAt ? new Date(item.createdAt).toISOString() : "",
      resolvedAt: item.resolvedAt ? new Date(item.resolvedAt).toISOString() : "",
    }));
    downloadCsv(`deposit-queue-${new Date().toISOString().slice(0, 10)}.csv`, bankDepositsToCsv(rows, CSV_COLUMNS));
  };

  return (
    <div className="arb-page portal-page admin-bank-deposits">
      <header className="portal-page-top">
        <div>
          <div className="eyebrow">Finance · Deposit desk</div>
          <h1>Bank-transfer deposits</h1>
          <p>Publish the receiving bank account and payment instructions each currency shows its customers, set the deposit policy, and review the pending deposit queue. Confirmed transfers are credited to the customer&apos;s wallet only through the ledger on the server.</p>
        </div>
        <button className="secondary-button" type="button" onClick={() => { void settingsQuery.refetch(); void queue.refetch(); void analyticsQuery.refetch(); }} disabled={settingsQuery.isFetching || queue.isFetching}>
          <RefreshCw size={14} /> Refresh
        </button>
      </header>

      {flash && <div className={`bank-admin-flash ${/saved|marked|credited|processing|resolved/i.test(flash) ? "success" : "error"}`} role="status">{flash}</div>}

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
        <div className="api-access-section-heading"><h2>Deposit policy</h2><span className="admin-live-chip"><Gauge size={13} /> Rotation, expiry &amp; dual approval</span></div>
        <div className="form-two">
          <label>Deposit reference validity (days)
            <input inputMode="numeric" value={validityDaysText} onChange={(event) => setValidityDaysText(event.target.value)} />
            <small>How long a customer&apos;s auto-generated reference is advised before rotation. Existing references still match until rotated.</small>
          </label>
          <label>Review SLA (hours)
            <input inputMode="numeric" value={slaHoursText} onChange={(event) => setSlaHoursText(event.target.value)} />
            <small>Open deposits older than this are flagged overdue in the queue and counted on the dashboard.</small>
          </label>
          <label>Auto-expiry window (hours, 0 = off)
            <input inputMode="numeric" value={expiryHoursText} onChange={(event) => setExpiryHoursText(event.target.value)} />
            <small>Unconfirmed deposits older than this are cancelled automatically by the background sweep.</small>
          </label>
        </div>
        <div className="bank-admin-fields">
          {CURRENCIES.map((currency) => (
            <label key={currency}>Second-approval threshold ({currency}, 0 = single approver)
              <input inputMode="decimal" value={thresholdsMajor[currency]} onChange={(event) => setThresholdsMajor((current) => ({ ...current, [currency]: event.target.value }))} />
              <small>A credit at or above this amount is held for a different administrator to approve.</small>
            </label>
          ))}
        </div>
        <div className="bank-admin-actions">
          <button className="primary-button" type="button" disabled={savePolicyMutation.isPending} onClick={() => void savePolicy()}>
            <Check size={14} /> {savePolicyMutation.isPending ? "Saving…" : "Save policy"}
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
            <button className="bank-deposit-export" type="button" disabled={!queueItems.length} onClick={exportCsv}><Download size={13} /> Export CSV</button>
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
                  const open = item.status === "submitted" || item.status === "processing" || item.status === "awaiting_approval";
                  const awaiting = item.status === "awaiting_approval";
                  const expanded = expandedRow === item.id;
                  return (
                    <Fragment key={item.id}>
                      <tr>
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
                          {item.hasProof && <div className="bank-admin-evidence"><a href={`/storage/${item.proofStorageKey}`} target="_blank" rel="noopener noreferrer"><Paperclip size={12} /> {item.proofFileName || "Proof of payment"}</a></div>}
                          {item.disputed && <div className="bank-admin-disputed" role="status"><Flag size={12} /> <span>Discrepancy reported by the customer{item.disputeNote ? `: ${item.disputeNote}` : "."}</span></div>}
                        </td>
                        <td>
                          <span className={`bank-deposit-status bank-deposit-status-${item.status}`}>{statusLabel(item.status)}</span>
                          {item.requiresSecondApproval && !awaiting && <span className="bank-admin-approval-note"><UserCheck size={11} /> needs 2nd approval</span>}
                          {item.externalReference && <small>Bank ref: {item.externalReference}</small>}
                          {item.resolutionNote && <small>{item.resolutionNote}</small>}
                        </td>
                        <td>
                          {open ? (
                            <div className="admin-withdrawal-pin-row-actions">
                              {awaiting ? (
                                <>
                                  <button className="secondary-button" type="button" onClick={() => beginResolve(item, "approved")}><CheckCircle2 size={13} /> Approve &amp; credit</button>
                                  <button className="secondary-button admin-withdrawal-pin-reset" type="button" onClick={() => beginResolve(item, "rejected")}><XCircle size={13} /> Reject</button>
                                </>
                              ) : (
                                <>
                                  <button className="secondary-button" type="button" onClick={() => beginResolve(item, "processing")}>Processing</button>
                                  <button className="secondary-button" type="button" onClick={() => beginResolve(item, "credited")}><CheckCircle2 size={13} /> Credit</button>
                                  <button className="secondary-button admin-withdrawal-pin-reset" type="button" onClick={() => beginResolve(item, "declined")}><XCircle size={13} /> Decline</button>
                                </>
                              )}
                              <button className="secondary-button" type="button" onClick={() => setExpandedRow(expanded ? null : item.id)}><History size={13} /> {expanded ? "Hide" : "Trail"}</button>
                              {item.disputed && (
                                <button className="secondary-button" type="button" onClick={() => { setDisputeForId(disputeForId === item.id ? null : item.id); setDisputeNote(""); }}><ShieldAlert size={13} /> Resolve issue</button>
                              )}
                            </div>
                          ) : (
                            <div className="admin-withdrawal-pin-row-actions">
                              <span className="admin-live-chip"><ShieldCheck size={13} /> Closed</span>
                              <button className="secondary-button" type="button" onClick={() => setExpandedRow(expanded ? null : item.id)}><History size={13} /> {expanded ? "Hide" : "Trail"}</button>
                            </div>
                          )}
                        </td>
                      </tr>
                      {(expanded || disputeForId === item.id) && (
                        <tr>
                          <td colSpan={5}>
                            {disputeForId === item.id && (
                              <div className="bank-deposit-dispute-form">
                                <label htmlFor={`bank-admin-dispute-${item.id}`}>Resolution note (kept on the audit trail)</label>
                                <textarea id={`bank-admin-dispute-${item.id}`} rows={2} maxLength={1000} value={disputeNote} onChange={(event) => setDisputeNote(event.target.value)} placeholder="What you found and how the discrepancy was settled." />
                                <button type="button" disabled={resolveDispute.isPending || disputeNote.trim().length < 3} onClick={() => resolveDispute.mutate({ depositId: item.id, note: disputeNote.trim() })}>
                                  {resolveDispute.isPending ? "Saving…" : "Resolve discrepancy"}
                                </button>
                              </div>
                            )}
                            {expanded && <DepositTimeline depositId={item.id} />}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {openRow !== null && (() => {
          const item = queueItems.find((entry) => entry.id === openRow);
          if (!item) return null;
          const credits = rowAction === "credited" || rowAction === "approved";
          const title = rowAction === "credited" ? "Credit" : rowAction === "approved" ? "Second-approval credit" : rowAction === "declined" || rowAction === "rejected" ? "Decline" : "Mark processing";
          return (
            <div className="bank-admin-currency-card" role="dialog" aria-label={`Resolve deposit ${item.depositReference}`}>
              <div className="bank-admin-currency-head">
                <h3>{title} · {item.depositReference}</h3>
                <span className="bank-admin-chip default">{formatAmount(item.amountMinor, item.currency)}</span>
              </div>
              {rowAction === "approved" && <p className="admin-ops-note" role="note"><UserCheck size={14} /> You are completing the second approval requested by another administrator. Confirming credits the customer through the ledger.</p>}
              {rowAction === "credited" && item.requiresSecondApproval && <p className="admin-ops-note" role="note"><UserCheck size={14} /> This amount is at or above the second-approval threshold: confirming will hold it for a different administrator to approve.</p>}
              <div className="bank-admin-fields">
                {credits && (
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
                  <Check size={14} /> {resolve.isPending ? "Saving…" : rowAction === "credited" ? "Credit wallet" : rowAction === "approved" ? "Approve & credit" : rowAction === "declined" || rowAction === "rejected" ? "Decline deposit" : "Mark processing"}
                </button>
                <button className="secondary-button" type="button" disabled={resolve.isPending} onClick={() => setOpenRow(null)}>Cancel</button>
              </div>
            </div>
          );
        })()}

        <p className="admin-ops-note" role="note"><ShieldCheck size={14} /> A credited deposit writes one immutable ledger entry (classified as a qualifying deposit) and notifies the customer. Amounts at or above the second-approval threshold are held for a different administrator. Declines never move funds.</p>
      </section>

      <p className="admin-policy-note" role="note"><Banknote size={14} /> Every value on this page is stored server-side and takes precedence over the built-in defaults. Customers see the receiving account, instructions and their unique auto-generated reference in the Deposit section of their portal.</p>
    </div>
  );
}

export default AdminBankDeposits;
