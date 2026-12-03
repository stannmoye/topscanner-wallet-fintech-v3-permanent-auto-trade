import { useMemo, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, ClipboardCopy, Clock3, RefreshCw, RotateCcw, Send, ShieldCheck, XCircle } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { bankDepositDetailFields, type BankDetailField } from "@shared/bank-deposits";
import "../bank-deposits.css";
import { currentDepositCurrency } from "../deposit-navigation";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";

const DEPOSIT_CURRENCIES = ["USD", "EUR", "GBP"] as const;
type DepositCurrency = (typeof DEPOSIT_CURRENCIES)[number];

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
    case "credited": return "Credited";
    case "declined": return "Declined";
    case "cancelled": return "Cancelled";
    default: return status;
  }
}

function depositStatusTone(status: string): "credited" | "open" | "closed" {
  if (status === "credited") return "credited";
  if (status === "submitted" || status === "processing") return "open";
  return "closed";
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

export function CustomerBankDeposits() {
  const [currency, setCurrency] = useState<DepositCurrency>(() => {
    const initial = currentDepositCurrency("USD").toUpperCase();
    return (DEPOSIT_CURRENCIES as readonly string[]).includes(initial) ? (initial as DepositCurrency) : "USD";
  });
  const balances = trpc.customer.balances.useQuery(undefined, { refetchInterval: (query) => visibilityAwareRefetchInterval(15_000, query.state.fetchFailureCount) });
  const instructions = trpc.customer.depositBankDetails.useQuery({ currency }, { refetchInterval: (query) => visibilityAwareRefetchInterval(30_000, query.state.fetchFailureCount) });
  const deposits = trpc.customer.bankDeposits.useQuery({ pageSize: 25 }, { refetchInterval: (query) => visibilityAwareRefetchInterval(15_000, query.state.fetchFailureCount) });
  const referenceHistory = trpc.customer.depositReferenceHistory.useQuery({ limit: 10 });
  const utils = trpc.useUtils();

  const [amountText, setAmountText] = useState("");
  const [senderName, setSenderName] = useState("");
  const [customerReference, setCustomerReference] = useState("");
  const [proofNote, setProofNote] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState(newIdempotencyKey);
  const [feedback, setFeedback] = useState("");
  const [receipt, setReceipt] = useState<any>(null);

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
  const isBusy = createDeposit.isPending || cancelDeposit.isPending || regenerate.isPending;
  const fields: BankDetailField[] = instructions.data?.details ? bankDepositDetailFields(instructions.data.details) : [];
  const depositItems = deposits.data?.items ?? [];

  const changeFormValue = (change: () => void) => {
    if (isBusy) return;
    change();
    setIdempotencyKey(newIdempotencyKey());
    setFeedback("");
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
      idempotencyKey,
    });
  };

  return (
    <section className="bank-deposit-panel" aria-labelledby="bank-deposit-heading">
      <header className="bank-deposit-heading">
        <div>
          <span className="bank-deposit-eyebrow">Bank transfer only · USD, EUR and GBP</span>
          <h2 id="bank-deposit-heading">Deposit funds</h2>
          <p>Send a bank transfer from your own account to the receiving account below, quoting your unique deposit reference. You will deposit into your own currency wallet; no conversion is performed.</p>
        </div>
        <button className="bank-deposit-refresh" type="button" onClick={() => { void instructions.refetch(); void deposits.refetch(); }} disabled={instructions.isFetching || deposits.isFetching}>
          <RefreshCw size={14} /> Refresh
        </button>
      </header>

      <div className="bank-deposit-currency-tabs" role="tablist" aria-label="Deposit currency">
        {DEPOSIT_CURRENCIES.map((code) => (
          <button key={code} type="button" role="tab" aria-selected={currency === code} className={currency === code ? "active" : ""} disabled={isBusy} onClick={() => changeFormValue(() => { setCurrency(code); setAmountText(""); })}>
            {code}
          </button>
        ))}
      </div>

      {instructions.data && !available && (
        <div className="bank-deposit-alert danger" role="alert">
          <AlertCircle size={15} />
          <span>{instructions.data.disabledNote || `${currency} bank transfers are temporarily unavailable. Please choose another currency or try again later.`}</span>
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
            <div className="bank-deposit-warning"><AlertCircle size={16} /><span>Bank transfers only. Never send cash, cheques or a transfer from a third party. Record the deposit here so it can be expected and credited.</span></div>
            {feedback && <div className={/^A new|^Deposit logged|^The deposit was/.test(feedback) ? "bank-deposit-feedback success" : "bank-deposit-feedback"} role="status">{feedback}</div>}
            <div className="bank-deposit-submit-row">
              <button className="bank-deposit-submit" type="submit" disabled={isBusy || !amountValid || !referenceValid}>
                <Send size={15} /> {createDeposit.isPending ? "Recording…" : "I have sent / will send this transfer"}
              </button>
            </div>
          </form>
        </>
      )}

      <div className="bank-deposit-history-heading"><h3>Deposit history</h3></div>
      {deposits.isLoading ? <p className="bank-deposit-empty" role="status">Loading deposit history…</p> : deposits.isError ? <div className="bank-deposit-error" role="alert">Deposit history could not be loaded. <button type="button" onClick={() => void deposits.refetch()}>Retry</button></div> : !depositItems.length ? <p className="bank-deposit-empty">No bank-transfer deposits have been recorded.</p> : (
        <div className="bank-deposit-list">
          {depositItems.map((deposit: any) => {
            const tone = depositStatusTone(deposit.status);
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
                {deposit.resolutionNote && <p>Note: {deposit.resolutionNote}</p>}
                {(deposit.status === "submitted" || deposit.status === "processing") && (
                  <button className="bank-deposit-cancel" type="button" disabled={isBusy} onClick={() => { if (globalThis.confirm?.("Cancel this deposit record? Only do this if you have not sent the transfer.")) cancelDeposit.mutate({ depositId: Number(deposit.id) }); }}>
                    <XCircle size={14} /> Cancel record
                  </button>
                )}
              </article>
            );
          })}
        </div>
      )}

      {(referenceHistory.data || []).length > 0 && (
        <details className="bank-deposit-ref-history">
          <summary>Deposit reference history</summary>
          <ul>
            {(referenceHistory.data || []).map((entry: any) => (
              <li key={entry.id}><span className="bank-detail-mono">{entry.reference}</span><small>{entry.currency} · {entry.reason} · {entry.createdAt ? new Date(entry.createdAt).toLocaleString() : ""}</small></li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
