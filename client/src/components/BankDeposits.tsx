import { useMemo, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, ClipboardCopy, Clock3, Download, Flag, History, Paperclip, RefreshCw, RotateCcw, Send, ShieldCheck, Trash2, XCircle } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { BANK_DEPOSIT_EVENT_LABELS, DEPOSIT_PROOF_ACCEPT, bankDepositDetailFields, bankDepositsToCsv, type BankDetailField } from "@shared/bank-deposits";
import "../bank-deposits.css";
import { currentDepositCurrency } from "../deposit-navigation";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";

const DEPOSIT_CURRENCIES = ["USD", "EUR", "GBP"] as const;
type DepositCurrency = (typeof DEPOSIT_CURRENCIES)[number];

type DepositProofMeta = {
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256?: string;
};

const CSV_COLUMNS = [
  { key: "depositReference", label: "Deposit reference" },
  { key: "currency", label: "Currency" },
  { key: "amount", label: "Amount" },
  { key: "customerReference", label: "Your bank reference" },
  { key: "status", label: "Status" },
  { key: "senderName", label: "Sender name" },
  { key: "createdAt", label: "Recorded at" },
];

function newIdempotencyKey() {
  return globalThis.crypto?.randomUUID?.() || `deposit-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function parseMinorUnits(raw: string, scale: number): number | null {
  const value = raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(value) || !Number.isInteger(scale) || scale < 0 || scale > 8) return null;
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

function formatAmount(amountMinor: number, currency: string, scale = 2) {
  return `${currency} ${new Intl.NumberFormat("en-US", {
    minimumFractionDigits: scale,
    maximumFractionDigits: scale,
  }).format(Number(amountMinor) / 10 ** scale)}`;
}

function depositStatusLabel(status: string) {
  switch (status) {
    case "submitted": return "Awaiting review";
    case "processing": return "Processing";
    case "awaiting_approval": return "Awaiting second approval";
    case "credited": return "Credited";
    case "declined": return "Declined";
    case "cancelled": return "Cancelled";
    default: return status;
  }
}

function depositStatusTone(status: string): "credited" | "open" | "closed" {
  if (status === "credited") return "credited";
  if (status === "submitted" || status === "processing" || status === "awaiting_approval") return "open";
  return "closed";
}

function isOpenStatus(status: string) {
  return status === "submitted" || status === "processing" || status === "awaiting_approval";
}

// Confirmation progress for the per-deposit bar: a bank transfer moves from
// review (submitted → processing → second approval) to credited. Declined and
// cancelled deposits stop at 0 because they are terminal, not in progress.
const DEPOSIT_REVIEW_MAX = 3;
function depositReviewStep(status: string): number {
  if (status === "credited") return DEPOSIT_REVIEW_MAX;
  if (status === "processing" || status === "awaiting_approval") return 2;
  if (status === "submitted") return 1;
  return 0;
}

/** Two-phase local upload: mint a scoped key, then PUT the bytes to it. */
async function uploadDepositProofFile(file: File): Promise<DepositProofMeta> {
  const mimeType = file.type || "application/octet-stream";
  if (!/^image\//.test(mimeType) && mimeType !== "application/pdf") {
    throw new Error("Attach a screenshot image or a PDF receipt of your transfer.");
  }
  const metaResponse = await fetch("/api/bank-deposits/proof/prepare-upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileName: file.name, mimeType, sizeBytes: file.size }),
  });
  if (!metaResponse.ok) {
    const detail = await metaResponse.json().catch(() => ({}));
    throw new Error(detail?.error || "The upload could not be prepared.");
  }
  const meta = await metaResponse.json();
  if (!meta?.uploadUrl || !meta?.storageKey) throw new Error("The upload details were incomplete.");
  const uploadResponse = await fetch(meta.uploadUrl, { method: "PUT", headers: { "Content-Type": mimeType }, body: file });
  if (!uploadResponse.ok) {
    const detail = await uploadResponse.json().catch(() => ({}));
    throw new Error(detail?.error || "The proof of payment could not be uploaded.");
  }
  let sha256: string | undefined;
  try {
    // Tamper-evidence: hash the bytes client-side so the desk can verify integrity.
    const digest = await globalThis.crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    sha256 = Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    sha256 = undefined;
  }
  return { storageKey: meta.storageKey, fileName: file.name, mimeType, sizeBytes: file.size, sha256 };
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

function CopyableField({ field }: { field: BankDetailField }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(field.value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="bank-detail-field">
      <span className="bank-detail-label">{field.label}</span>
      <div className="bank-detail-value">
        <span className={field.monospace ? "bank-detail-mono" : undefined}>{field.value}</span>
        {field.copyable && (
          <button type="button" className="bank-detail-copy" aria-label={`Copy ${field.label}`} onClick={copy}>
            {copied ? <CheckCircle2 size={14} /> : <ClipboardCopy size={14} />} {copied ? "Copied" : "Copy"}
          </button>
        )}
      </div>
    </div>
  );
}

/** Lazy audit-trail timeline for one deposit, loaded only while expanded. */
function DepositActivity({ depositId, enabled }: { depositId: number; enabled: boolean }) {
  const events = trpc.customer.depositEvents.useQuery({ depositId }, { enabled });
  if (!enabled) return null;
  if (events.isLoading) return <p className="bank-deposit-timeline-empty" role="status">Loading activity…</p>;
  if (events.isError) return <p className="bank-deposit-timeline-empty">Activity could not be loaded.</p>;
  const rows = events.data || [];
  if (!rows.length) return <p className="bank-deposit-timeline-empty">No activity recorded yet.</p>;
  return (
    <ol className="bank-deposit-timeline">
      {rows.map((event: any) => (
        <li key={event.id}>
          <span className="bank-deposit-timeline-dot" aria-hidden="true" />
          <div>
            <strong>{BANK_DEPOSIT_EVENT_LABELS[event.event] || event.event}</strong>
            <small>
              {event.createdAt ? new Date(event.createdAt).toLocaleString() : ""}
              {event.actorType === "admin" ? " · deposit desk" : event.actorType === "system" ? " · automatic" : ""}
            </small>
            {event.detail && <p>{event.detail}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function CustomerBankDeposits({ initialCurrency }: { initialCurrency?: string }) {
  const [currency] = useState<DepositCurrency>(() => {
    const requested = String(initialCurrency ?? currentDepositCurrency("USD")).toUpperCase();
    return (DEPOSIT_CURRENCIES as readonly string[]).includes(requested) ? (requested as DepositCurrency) : "USD";
  });
  const balances = trpc.customer.balances.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(15_000, query.state.fetchFailureCount) });
  const instructions = trpc.customer.depositBankDetails.useQuery({ currency }, { refetchInterval: (query) => visibilityAwareRefetchInterval(30_000, query.state.fetchFailureCount) });
  const deposits = trpc.customer.bankDeposits.useQuery({ pageSize: 25, currency }, { refetchInterval: (query) => visibilityAwareRefetchInterval(15_000, query.state.fetchFailureCount) });
  const referenceHistory = trpc.customer.depositReferenceHistory.useQuery({ limit: 10 });
  const utils = trpc.useUtils();

  const [amountText, setAmountText] = useState("");
  const [senderName, setSenderName] = useState("");
  const [customerReference, setCustomerReference] = useState("");
  const [proofNote, setProofNote] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [feedback, setFeedback] = useState("");
  const [receipt, setReceipt] = useState<any>(null);

  const [formProof, setFormProof] = useState<DepositProofMeta | null>(null);
  const [formProofBusy, setFormProofBusy] = useState(false);
  const [busyDepositId, setBusyDepositId] = useState<number | null>(null);
  const [expandedActivity, setExpandedActivity] = useState<number | null>(null);
  const [disputeForId, setDisputeForId] = useState<number | null>(null);
  const [disputeNote, setDisputeNote] = useState("");

  const regenerate = trpc.customer.regenerateDepositReference.useMutation({
    onSuccess: (row) => {
      setFeedback(`A new ${currency} deposit reference was generated: ${row.reference}. Update any saved payment details — the previous reference no longer matches.`);
      void utils.customer.depositBankDetails.invalidate();
      void utils.customer.depositReferences.invalidate();
      void referenceHistory.refetch();
    },
    onError: (error) => setFeedback(error.message),
  });

  const createDeposit = trpc.customer.createDeposit.useMutation({
    onSuccess: (result) => {
      setReceipt(result.deposit);
      setFeedback(`Deposit logged with reference ${result.deposit.depositReference}. Send the bank transfer quoting ${instructions.data?.reference || "your deposit reference"}. It will be credited once the bank confirms the funds.`);
      setAmountText("");
      setCustomerReference("");
      setProofNote("");
      setSenderName("");
      setFormProof(null);
      setIdempotencyKey(newIdempotencyKey());
      void deposits.refetch();
    },
    onError: (error) => setFeedback(error.message),
  });

  const cancelDeposit = trpc.customer.cancelDeposit.useMutation({
    onSuccess: () => {
      setFeedback("The deposit was cancelled before review.");
      void deposits.refetch();
    },
    onError: (error) => setFeedback(error.message),
  });

  const attachProof = trpc.customer.attachDepositProof.useMutation();
  const removeProof = trpc.customer.removeDepositProof.useMutation();
  const disputeDeposit = trpc.customer.disputeDeposit.useMutation();

  const scale = useMemo(() => {
    const entry = (balances.data?.currencies || []).find((item: any) => String(item.code).toUpperCase() === currency);
    return Math.max(0, Math.min(8, Number(entry?.scale ?? 2)));
  }, [balances.data?.currencies, currency]);

  const limits = instructions.data?.limits;
  const velocity = instructions.data?.velocity;
  const available = instructions.data?.available !== false;
  const presets = instructions.data?.presets ?? [];
  const amountMinor = parseMinorUnits(amountText, scale);
  const belowMinimum = Boolean(limits && amountMinor !== null && amountMinor < limits.minimumMinor);
  const aboveMaximum = Boolean(limits && amountMinor !== null && amountMinor > limits.maximumMinor);
  const exceedsDaily = Boolean(velocity && velocity.dailyMinor > 0 && amountMinor !== null && velocity.usedTodayMinor + amountMinor > velocity.dailyMinor);
  const exceedsMonthly = Boolean(velocity && velocity.monthlyMinor > 0 && amountMinor !== null && velocity.usedMonthMinor + amountMinor > velocity.monthlyMinor);
  const amountValid = amountMinor !== null && amountMinor > 0 && !belowMinimum && !aboveMaximum && !exceedsDaily && !exceedsMonthly;
  const referenceValid = customerReference.trim().length >= 4;
  const isBusy = createDeposit.isPending || cancelDeposit.isPending || regenerate.isPending || formProofBusy;
  const fields: BankDetailField[] = instructions.data?.details ? bankDepositDetailFields(instructions.data.details) : [];
  const depositItems = deposits.data?.items ?? [];
  // The reference history is account-wide; show only this page's currency.
  const currencyReferenceHistory = (referenceHistory.data || []).filter((entry: any) => String(entry.currency).toUpperCase() === currency);

  const changeFormValue = (change: () => void) => {
    if (isBusy) return;
    change();
    setIdempotencyKey(newIdempotencyKey());
    setFeedback("");
  };

  const pickFormProof = async (file: File) => {
    setFormProofBusy(true);
    setFeedback("");
    try {
      const proof = await uploadDepositProofFile(file);
      setFormProof(proof);
      setFeedback(`Attached ${proof.fileName}.`);
    } catch (error: any) {
      setFeedback(error?.message || "The proof could not be attached.");
    } finally {
      setFormProofBusy(false);
    }
  };

  const attachProofFor = async (depositId: number, file: File) => {
    setBusyDepositId(depositId);
    setFeedback("");
    try {
      const proof = await uploadDepositProofFile(file);
      await attachProof.mutateAsync({ depositId, ...proof });
      setFeedback("Proof of payment attached.");
      await deposits.refetch();
    } catch (error: any) {
      setFeedback(error?.message || "The proof could not be attached.");
    } finally {
      setBusyDepositId(null);
    }
  };

  const removeProofFor = async (depositId: number) => {
    setBusyDepositId(depositId);
    setFeedback("");
    try {
      await removeProof.mutateAsync({ depositId });
      setFeedback("Proof of payment removed.");
      await deposits.refetch();
    } catch (error: any) {
      setFeedback(error?.message || "The proof could not be removed.");
    } finally {
      setBusyDepositId(null);
    }
  };

  const submitDispute = async (depositId: number) => {
    setBusyDepositId(depositId);
    setFeedback("");
    try {
      await disputeDeposit.mutateAsync({ depositId, note: disputeNote.trim() });
      setFeedback("Thank you — the deposit desk has been notified of the discrepancy and will investigate.");
      setDisputeForId(null);
      setDisputeNote("");
      await deposits.refetch();
    } catch (error: any) {
      setFeedback(error?.message || "The discrepancy could not be reported.");
    } finally {
      setBusyDepositId(null);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isBusy || !available || !amountValid || amountMinor === null || !referenceValid) return;
    setFeedback("");
    createDeposit.mutate({
      currency,
      amountMinor,
      customerReference: customerReference.trim(),
      senderName: senderName.trim() || undefined,
      proofNote: proofNote.trim() || undefined,
      proof: formProof ?? undefined,
      idempotencyKey,
    });
  };

  const exportCsv = () => {
    const rows = depositItems.map((deposit: any) => ({
      depositReference: deposit.depositReference,
      currency: deposit.currency,
      amount: formatAmount(Number(deposit.amountMinor), deposit.currency, 2),
      customerReference: deposit.customerReference,
      status: depositStatusLabel(deposit.status),
      senderName: deposit.senderName || "",
      createdAt: deposit.createdAt ? new Date(deposit.createdAt).toISOString() : "",
    }));
    downloadCsv(`deposits-${new Date().toISOString().slice(0, 10)}.csv`, bankDepositsToCsv(rows, CSV_COLUMNS));
  };

  return (
    <section className="bank-deposit-panel" aria-labelledby="bank-deposit-heading">
      <header className="bank-deposit-heading">
        <div>
          <span className="bank-deposit-eyebrow">Bank transfer only · {currency}</span>
          <h2 id="bank-deposit-heading">Deposit {currency}</h2>
          <p>Send a bank transfer from your own account to the receiving account below, quoting your unique deposit reference. You will deposit into your own {currency} wallet; no conversion is performed.</p>
        </div>
        <button className="bank-deposit-refresh" type="button" onClick={() => { void instructions.refetch(); void deposits.refetch(); }} disabled={instructions.isFetching || deposits.isFetching}>
          <RefreshCw size={14} /> Refresh
        </button>
      </header>

      {instructions.data && !available && (
        <div className="bank-deposit-alert danger" role="alert">
          <AlertCircle size={15} />
          <span>{instructions.data.disabledNote || `${currency} bank transfers are temporarily unavailable. Please try again later.`}</span>
        </div>
      )}

      {instructions.isLoading ? (
        <div className="bank-deposit-note" role="status"><Clock3 size={15} /> Loading {currency} banking details…</div>
      ) : instructions.isError ? (
        <div className="bank-deposit-alert" role="alert"><AlertCircle size={15} /> <span>Banking details could not be loaded.</span><button type="button" onClick={() => void instructions.refetch()}>Retry</button></div>
      ) : (
        <>
          <section className="bank-deposit-reference" aria-label="Your unique deposit reference">
            <div>
              <span className="bank-deposit-eyebrow">Your {currency} deposit reference</span>
              <strong className="bank-deposit-reference-value">{instructions.data?.reference}</strong>
              <small>Quote this reference on every {currency} transfer so we can credit your wallet automatically. It is unique to your account.</small>
              {instructions.data?.referenceExpiresAt && <small>Rotate before {new Date(instructions.data.referenceExpiresAt).toLocaleDateString()} · rotated {instructions.data.rotatedCount} time(s).</small>}
            </div>
            <button type="button" className="bank-deposit-regenerate" disabled={isBusy || regenerate.isPending} onClick={() => regenerate.mutate({ currency })}>
              <RotateCcw size={14} /> {regenerate.isPending ? "Regenerating…" : "Regenerate"}
            </button>
          </section>

          <section className="bank-deposit-details" aria-label={`${currency} banking details`}>
            <h3>Receiving {currency} account</h3>
            <div className="bank-detail-grid">
              {fields.map((field) => <CopyableField key={field.key} field={field} />)}
            </div>
          </section>

          <section className="bank-deposit-instructions" aria-label="How to send the payment">
            <h3>How to send your {currency} payment</h3>
            <ol>
              {(instructions.data?.details?.instructions || []).map((line, index) => <li key={index}>{line}</li>)}
            </ol>
            {(instructions.data?.details?.notes || []).length > 0 && (
              <ul className="bank-deposit-notes">
                {(instructions.data?.details?.notes || []).map((line, index) => <li key={index}><ShieldCheck size={13} /> {line}</li>)}
              </ul>
            )}
          </section>

          <form className="bank-deposit-form" onSubmit={submit}>
            {presets.length > 0 && (
              <div className="bank-deposit-presets bank-admin-wide" aria-label="Quick amounts">
                {presets.map((preset) => (
                  <button key={preset} type="button" disabled={isBusy || !available} onClick={() => changeFormValue(() => setAmountText((preset / 10 ** scale).toFixed(scale)))}>
                    {formatAmount(preset, currency, scale)}
                  </button>
                ))}
              </div>
            )}
            <div className="bank-deposit-form-field">
              <label htmlFor="bank-deposit-amount">Amount you will send ({currency})</label>
              <input id="bank-deposit-amount" type="text" inputMode="decimal" autoComplete="off" placeholder={scale ? `0.${"0".repeat(Math.min(scale, 2))}` : "0"} value={amountText} disabled={isBusy || !available} onChange={(event) => changeFormValue(() => setAmountText(event.target.value))} />
              {limits && <small>Minimum {formatAmount(limits.minimumMinor, currency, scale)} · maximum {formatAmount(limits.maximumMinor, currency, scale)}.</small>}
              {velocity && (velocity.dailyMinor > 0 || velocity.monthlyMinor > 0) && (
                <small>
                  Deposited today {formatAmount(velocity.usedTodayMinor, currency, scale)}{velocity.dailyMinor > 0 ? ` of ${formatAmount(velocity.dailyMinor, currency, scale)}` : ""} · this month {formatAmount(velocity.usedMonthMinor, currency, scale)}{velocity.monthlyMinor > 0 ? ` of ${formatAmount(velocity.monthlyMinor, currency, scale)}` : ""}.
                </small>
              )}
              {belowMinimum && <small className="bank-deposit-error">This is below the minimum {currency} deposit.</small>}
              {aboveMaximum && <small className="bank-deposit-error">This is above the maximum {currency} deposit.</small>}
              {exceedsDaily && <small className="bank-deposit-error">This would exceed your daily {currency} deposit limit.</small>}
              {exceedsMonthly && <small className="bank-deposit-error">This would exceed your monthly {currency} deposit limit.</small>}
            </div>
            <div className="bank-deposit-form-field">
              <label htmlFor="bank-deposit-bank-ref">Your bank transfer reference</label>
              <input id="bank-deposit-bank-ref" type="text" autoComplete="off" value={customerReference} disabled={isBusy || !available} placeholder="The reference your own bank shows on the transfer" onChange={(event) => changeFormValue(() => setCustomerReference(event.target.value))} />
              <small>Enter the reference / transaction ID your bank attaches to the outgoing transfer, so we can match it.</small>
            </div>
            <div className="bank-deposit-form-field">
              <label htmlFor="bank-deposit-sender">Account holder name (optional)</label>
              <input id="bank-deposit-sender" type="text" autoComplete="off" value={senderName} disabled={isBusy} placeholder="The name on the sending bank account" onChange={(event) => changeFormValue(() => setSenderName(event.target.value))} />
            </div>
            <div className="bank-deposit-form-field">
              <label htmlFor="bank-deposit-note">Proof / note (optional)</label>
              <textarea id="bank-deposit-note" rows={3} maxLength={500} value={proofNote} disabled={isBusy} placeholder="Any detail that helps us match your payment (e.g. the sending bank or value date)." onChange={(event) => changeFormValue(() => setProofNote(event.target.value))} />
            </div>
            <div className="bank-deposit-form-field">
              <label htmlFor="bank-deposit-proof">Proof of payment (optional)</label>
              {formProof ? (
                <div className="bank-deposit-proof-chip">
                  <Paperclip size={14} />
                  <span>{formProof.fileName}</span>
                  <button type="button" disabled={isBusy} onClick={() => setFormProof(null)} aria-label="Remove attached proof"><Trash2 size={13} /></button>
                </div>
              ) : (
                <label className="bank-deposit-proof-picker" htmlFor="bank-deposit-proof">
                  <Paperclip size={14} /> {formProofBusy ? "Uploading…" : "Attach screenshot or PDF receipt"}
                  <input id="bank-deposit-proof" type="file" accept={DEPOSIT_PROOF_ACCEPT} disabled={isBusy || !available} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void pickFormProof(file); }} />
                </label>
              )}
              <small>Attach a screenshot or PDF of your transfer confirmation now, or add it later from your deposit history. Maximum 15 MB.</small>
            </div>
            <div className="bank-deposit-warning"><AlertCircle size={16} /><span>Bank transfers only. Never send cash, cheques or a transfer from a third party. Record the deposit here so it can be expected and credited.</span></div>
            {feedback && <div className={/^A new|^Deposit logged|^The deposit was|^Attached|^Proof of payment|^Thank you/.test(feedback) ? "bank-deposit-feedback success" : "bank-deposit-feedback"} role="status">{feedback}</div>}
            <div className="bank-deposit-submit-row">
              <button className="bank-deposit-submit" type="submit" disabled={isBusy || !amountValid || !referenceValid}>
                <Send size={15} /> {createDeposit.isPending ? "Recording…" : "I have sent / will send this transfer"}
              </button>
            </div>
          </form>
        </>
      )}

      <div className="bank-deposit-history-heading">
        <h3>{currency} deposit history</h3>
        {depositItems.length > 0 && (
          <button className="bank-deposit-export" type="button" onClick={exportCsv}>
            <Download size={14} /> Export CSV
          </button>
        )}
      </div>
      {deposits.isLoading ? <p className="bank-deposit-empty" role="status">Loading deposit history…</p> : deposits.isError ? <div className="bank-deposit-error" role="alert">Deposit history could not be loaded. <button type="button" onClick={() => void deposits.refetch()}>Retry</button></div> : !depositItems.length ? <p className="bank-deposit-empty">No bank-transfer deposits have been recorded.</p> : (
        <div className="bank-deposit-list">
          {depositItems.map((deposit: any) => {
            const tone = depositStatusTone(deposit.status);
            const open = isOpenStatus(deposit.status);
            const rowBusy = busyDepositId === Number(deposit.id);
            return (
              <article className="bank-deposit-item" key={deposit.id}>
                <div className="bank-deposit-item-top">
                  <div><strong>{formatAmount(Number(deposit.amountMinor), deposit.currency, 2)}</strong><small>{deposit.depositReference}</small></div>
                  <span className={`bank-deposit-status bank-deposit-status-${deposit.status}`}>
                    {tone === "credited" ? <CheckCircle2 size={13} /> : tone === "open" ? <Clock3 size={13} /> : <XCircle size={13} />}
                    {depositStatusLabel(deposit.status)}
                  </span>
                </div>
                <div className="bank-deposit-item-details">
                  <span>Your bank reference: {deposit.customerReference}</span>
                  <time>{deposit.createdAt ? new Date(deposit.createdAt).toLocaleString() : ""}</time>
                </div>
                <div
                  className="bank-deposit-review-progress"
                  role="progressbar"
                  aria-label={`Deposit ${deposit.depositReference} review progress`}
                  aria-valuemin={0}
                  aria-valuemax={DEPOSIT_REVIEW_MAX}
                  aria-valuenow={depositReviewStep(deposit.status)}
                  aria-valuetext={depositStatusLabel(deposit.status)}
                >
                  <span className="bank-deposit-review-bar" style={{ width: `${(depositReviewStep(deposit.status) / DEPOSIT_REVIEW_MAX) * 100}%` }} />
                </div>
                {deposit.disputed && <div className="bank-deposit-disputed" role="status"><Flag size={13} /> Discrepancy reported — the deposit desk is investigating.</div>}
                {deposit.resolutionNote && <p>Note: {deposit.resolutionNote}</p>}

                <div className="bank-deposit-item-proof">
                  {deposit.proofStorageKey ? (
                    <>
                      <a className="bank-deposit-proof-link" href={`/storage/${deposit.proofStorageKey}`} target="_blank" rel="noopener noreferrer">
                        <Paperclip size={13} /> {deposit.proofFileName || "Proof of payment"}
                      </a>
                      {open && (
                        <button className="bank-deposit-proof-action" type="button" disabled={rowBusy} onClick={() => { if (globalThis.confirm?.("Remove the attached proof of payment?")) void removeProofFor(Number(deposit.id)); }}>
                          <Trash2 size={13} /> Remove
                        </button>
                      )}
                    </>
                  ) : open ? (
                    <label className={`bank-deposit-proof-picker small${rowBusy ? " is-busy" : ""}`}>
                      <Paperclip size={13} /> {rowBusy ? "Uploading…" : "Upload proof"}
                      <input type="file" accept={DEPOSIT_PROOF_ACCEPT} disabled={rowBusy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void attachProofFor(Number(deposit.id), file); }} />
                    </label>
                  ) : null}
                </div>

                <div className="bank-deposit-item-actions">
                  {open && (
                    <button className="bank-deposit-cancel" type="button" disabled={rowBusy} onClick={() => { if (globalThis.confirm?.("Cancel this deposit record? Only do this if you have not sent the transfer.")) cancelDeposit.mutate({ depositId: Number(deposit.id) }); }}>
                      <XCircle size={14} /> Cancel record
                    </button>
                  )}
                  <button className="bank-deposit-secondary" type="button" onClick={() => setExpandedActivity(expandedActivity === Number(deposit.id) ? null : Number(deposit.id))}>
                    <History size={14} /> {expandedActivity === Number(deposit.id) ? "Hide activity" : "Activity"}
                  </button>
                  {!deposit.disputed && deposit.status !== "cancelled" && (
                    <button className="bank-deposit-secondary" type="button" disabled={rowBusy} onClick={() => { setDisputeForId(disputeForId === Number(deposit.id) ? null : Number(deposit.id)); setDisputeNote(""); }}>
                      <Flag size={14} /> Report issue
                    </button>
                  )}
                </div>

                {disputeForId === Number(deposit.id) && (
                  <div className="bank-deposit-dispute-form">
                    <label htmlFor={`bank-deposit-dispute-${deposit.id}`}>Tell us what happened (e.g. you sent the transfer but it has not been credited)</label>
                    <textarea id={`bank-deposit-dispute-${deposit.id}`} rows={3} maxLength={1000} value={disputeNote} disabled={rowBusy} onChange={(event) => setDisputeNote(event.target.value)} />
                    <button type="button" disabled={rowBusy || disputeNote.trim().length < 10} onClick={() => void submitDispute(Number(deposit.id))}>
                      {rowBusy ? "Sending…" : "Report discrepancy"}
                    </button>
                  </div>
                )}

                {expandedActivity === Number(deposit.id) && <DepositActivity depositId={Number(deposit.id)} enabled />}
              </article>
            );
          })}
        </div>
      )}

      {receipt?.proofStorageKey && <p className="bank-deposit-empty">A proof of payment is attached to {receipt.depositReference}.</p>}

      {currencyReferenceHistory.length > 0 && (
        <details className="bank-deposit-ref-history">
          <summary>Deposit reference history</summary>
          <ul>
            {currencyReferenceHistory.map((entry: any) => (
              <li key={entry.id}><span className="bank-detail-mono">{entry.reference}</span><small>{entry.currency} · {entry.reason} · {entry.createdAt ? new Date(entry.createdAt).toLocaleString() : ""}</small></li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
