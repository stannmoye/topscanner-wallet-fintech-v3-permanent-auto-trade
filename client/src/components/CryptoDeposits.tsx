import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { AlertCircle, CheckCircle2, ClipboardCopy, Clock3, ExternalLink, History, QrCode, RefreshCw, ShieldCheck } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { CRYPTO_DEPOSIT_EVENT_LABELS, cryptoDepositChainLabel, cryptoDepositExplorerUrl, formatChainAmount, isCryptoDepositChain, type CryptoDepositChain } from "@shared/crypto-deposits";
import "../bank-deposits.css";
import "../crypto-deposits.css";
import { readDepositAddressBook, setDepositAddressLabel } from "../deposit-navigation";
import { visibilityAwareRefetchInterval } from "../visibility-aware-polling";

/**
 * Customer crypto deposit panel (BTC / ETH / USDT).
 *
 * Shows one permanent, non-expiring address per enabled chain, derived
 * watch-only from the platform public key. The QR code is rendered locally in
 * the browser — the address never leaves the device. There is intentionally no
 * withdrawal control here: credited balances move out only through the manual
 * administrative payout/withdrawal process.
 */

function statusLabel(status: string): string {
  switch (status) {
    case "detected": return "Detected · confirming";
    case "confirmed": return "Confirmed · awaiting credit";
    case "credited": return "Credited";
    case "dismissed": return "Dismissed";
    default: return status;
  }
}

function shorten(value: string, head = 10, tail = 8): string {
  const text = String(value ?? "");
  return text.length > head + tail + 1 ? `${text.slice(0, head)}…${text.slice(-tail)}` : text;
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button type="button" className="crypto-copy-button" aria-label={`Copy ${label}`} onClick={copy}>
      {copied ? <CheckCircle2 size={14} /> : <ClipboardCopy size={14} />} {copied ? "Copied" : "Copy address"}
    </button>
  );
}

/** Lazy audit trail for one deposit, loaded only while expanded. */
function DepositActivity({ depositId, enabled }: { depositId: number; enabled: boolean }) {
  const events = trpc.customer.cryptoDepositEvents.useQuery({ depositId }, { enabled });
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
            <strong>{CRYPTO_DEPOSIT_EVENT_LABELS[event.event] || event.event}</strong>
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

export function CustomerCryptoDeposits({ initialChain }: { initialChain?: string }) {
  const addresses = trpc.customer.cryptoDepositAddresses.useQuery(undefined, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(30_000, query.state.fetchFailureCount),
  });
  // The wallet tile chosen by the customer fixes this page to one chain; we
  // never fall back to another chain's address, so BTC content can never appear
  // on the Ethereum or USDT page.
  const requestedChain: CryptoDepositChain | null = isCryptoDepositChain(initialChain) ? (String(initialChain).trim().toUpperCase() as CryptoDepositChain) : null;
  const deposits = trpc.customer.cryptoDeposits.useQuery({ pageSize: 25, chain: requestedChain ?? undefined }, {
    refetchInterval: (query) => visibilityAwareRefetchInterval(20_000, query.state.fetchFailureCount),
  });

  const chains = addresses.data?.chains ?? [];
  const active = requestedChain ? (chains.find((entry: any) => entry.chain === requestedChain) ?? null) : (chains[0] ?? null);
  const chainLabel = active?.label ?? (requestedChain ? cryptoDepositChainLabel(requestedChain) : "Crypto");
  const [expandedActivity, setExpandedActivity] = useState<number | null>(null);
  const [showQrFor, setShowQrFor] = useState<string | null>(null);
  // The address book is a local convenience: the customer tags each permanent
  // address with a friendly label so the chains are easy to tell apart.
  const [bookLabels, setBookLabels] = useState<Record<string, string>>(() => readDepositAddressBook());

  const depositItems = deposits.data?.items ?? [];
  const bookEntries = chains.filter((entry: any) => entry.available && entry.address);

  return (
    <section className="bank-deposit-panel" aria-labelledby="crypto-deposit-heading">
      <header className="bank-deposit-heading">
        <div>
          <span className="bank-deposit-eyebrow">{chainLabel}</span>
          <h2 id="crypto-deposit-heading">Deposit {chainLabel}</h2>
          <p>Send {chainLabel} to your own permanent address below. This address belongs to your account only, never expires, and can be reused for any number of deposits. Nothing here can move funds out.</p>
        </div>
        <button className="bank-deposit-refresh" type="button" onClick={() => { void addresses.refetch(); void deposits.refetch(); }} disabled={addresses.isFetching || deposits.isFetching}>
          <RefreshCw size={14} /> Refresh
        </button>
      </header>

      {addresses.isLoading ? (
        <div className="bank-deposit-note" role="status"><Clock3 size={15} /> Loading your deposit address…</div>
      ) : addresses.isError ? (
        <div className="bank-deposit-alert" role="alert"><AlertCircle size={15} /> <span>Your deposit address could not be loaded.</span><button type="button" onClick={() => void addresses.refetch()}>Retry</button></div>
      ) : !chains.length ? (
        <div className="bank-deposit-alert" role="alert"><AlertCircle size={15} /> <span>Crypto deposits are not open yet. Please check back later.</span></div>
      ) : (
        <>
          {!active && (
            <div className="bank-deposit-alert" role="alert">
              <AlertCircle size={15} />
              <span>{chainLabel} deposits are not available for your account right now.</span>
            </div>
          )}

          {active && !active.available && (
            <div className="bank-deposit-alert danger" role="alert">
              <AlertCircle size={15} />
              <span>{active.unavailableReason || `${active.label} deposits are temporarily unavailable.`}</span>
            </div>
          )}

          {active && active.available && active.address && (
            <>
              <div className="crypto-address-card">
                <div className="crypto-address-qr" aria-hidden="true">
                  <QRCodeSVG value={active.address.address} size={132} level="M" marginSize={2} />
                </div>
                <div className="crypto-address-body">
                  <span className="crypto-address-label">Your permanent {active.label} deposit address</span>
                  <code className="crypto-address-value">{active.address.address}</code>
                  <div className="crypto-address-row">
                    <CopyButton value={active.address.address} label={`${active.label} deposit address`} />
                    <span className="crypto-address-label">{active.networkLabel}</span>
                  </div>
                  <div className="crypto-address-meta">
                    <span className="crypto-pill">Minimum <strong>{formatChainAmount(active.chain, active.minimumMinor)} {active.chain}</strong></span>
                    <span className="crypto-pill">{active.confirmations} confirmations required</span>
                    {active.assetType === "token" && <span className="crypto-pill warn">ERC-20 USDT on Ethereum only</span>}
                  </div>
                  <div className="crypto-permanent">
                    <ShieldCheck size={15} />
                    <span>This address is permanent and never expires. It is watch-only — no key that could move your funds is stored on this server.</span>
                  </div>
                </div>
              </div>

              <section className="bank-deposit-instructions" aria-label={`How to deposit ${active.label}`}>
                <h3>How to deposit {active.label}</h3>
                <ul className="crypto-warn-list">
                  <li><AlertCircle size={13} /> Send only <strong>{active.label}</strong> on its own network (<strong>{active.networkLabel}</strong>) to this address. {active.addressHint}</li>
                  {active.assetType === "token" ? (
                    <li><AlertCircle size={13} /> Only the genuine ERC-20 USDT contract is credited: <code className="crypto-admin-mono">{active.tokenContract}</code>. Any other token sent here is ignored and cannot be recovered.</li>
                  ) : (
                    <li><AlertCircle size={13} /> Sending any other asset or network to this address will result in permanent loss.</li>
                  )}
                  <li><Clock3 size={13} /> You are credited after the required confirmations. On-chain crediting is confirmed and posted manually by our deposit desk.</li>
                  <li><ShieldCheck size={13} /> Crypto deposits are not automatically spendable: balances leave your account only through the manual withdrawal process, exactly like a fiat withdrawal.</li>
                </ul>
              </section>
            </>
          )}

          {bookEntries.length > 0 && (
            <section className="crypto-address-book" aria-label="Deposit address book">
              <header className="crypto-address-book-head">
                <div>
                  <span className="bank-deposit-eyebrow">Address book</span>
                  <h3>Your deposit addresses</h3>
                </div>
                <small>Every enabled chain&apos;s permanent address. Add a label so you can tell them apart, copy one, or show its own QR code.</small>
              </header>
              <ul className="crypto-address-book-list">
                {bookEntries.map((entry: any) => (
                  <li key={entry.chain} className="crypto-address-book-row">
                    <div className="crypto-address-book-row-top">
                      <span className="crypto-pill">{entry.label}</span>
                      <strong>{bookLabels[entry.chain] || "No label yet"}</strong>
                    </div>
                    <code className="crypto-address-book-value">{entry.address.address}</code>
                    <div className="crypto-address-book-row-actions">
                      <CopyButton value={entry.address.address} label={`${entry.label} deposit address`} />
                      <button
                        type="button"
                        className="crypto-copy-button"
                        aria-expanded={showQrFor === entry.chain}
                        onClick={() => setShowQrFor(showQrFor === entry.chain ? null : entry.chain)}
                      >
                        <QrCode size={14} /> {showQrFor === entry.chain ? `Hide ${entry.label} QR` : `${entry.label} QR code`}
                      </button>
                    </div>
                    {showQrFor === entry.chain && (
                      <div className="crypto-address-book-qr" aria-hidden="true">
                        <QRCodeSVG value={entry.address.address} size={120} level="M" marginSize={2} />
                      </div>
                    )}
                    <label className="crypto-address-book-label-field">
                      <span>Address label</span>
                      <input
                        type="text"
                        autoComplete="off"
                        defaultValue={bookLabels[entry.chain] || ""}
                        placeholder={`e.g. My ${entry.label} savings`}
                        onBlur={(event) => setBookLabels(setDepositAddressLabel(entry.chain, event.target.value))}
                      />
                    </label>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <div className="bank-deposit-history-heading">
        <h3>{chainLabel} deposit history</h3>
      </div>
      {deposits.isLoading ? <p className="bank-deposit-empty" role="status">Loading deposit history…</p> : deposits.isError ? <div className="bank-deposit-error" role="alert">Deposit history could not be loaded. <button type="button" onClick={() => void deposits.refetch()}>Retry</button></div> : !depositItems.length ? <p className="bank-deposit-empty">No {chainLabel} deposits have been recorded yet.</p> : (
        <div className="bank-deposit-list">
          {depositItems.map((deposit: any) => {
            const requiredConfirmations = Number(deposit.requiredConfirmations) || 0;
            const confirmations = Number(deposit.confirmations) || 0;
            const confirmed = confirmations >= requiredConfirmations && requiredConfirmations > 0;
            const confirmationPercent = requiredConfirmations > 0
              ? Math.min(100, Math.round((Math.min(confirmations, requiredConfirmations) / requiredConfirmations) * 100))
              : confirmations > 0 ? 100 : 0;
            return (
              <article className="bank-deposit-item" key={deposit.id}>
                <div className="bank-deposit-item-top">
                  <div>
                    <strong>{formatChainAmount(deposit.chain, deposit.amountMinor)} {deposit.chain}</strong>
                    <small>{deposit.detectedAt ? new Date(deposit.detectedAt).toLocaleString() : ""}</small>
                  </div>
                  <span className={`bank-deposit-status crypto-status-${deposit.status}`}>
                    {deposit.status === "credited" ? <CheckCircle2 size={13} /> : deposit.status === "dismissed" ? <AlertCircle size={13} /> : <Clock3 size={13} />}
                    {statusLabel(deposit.status)}
                  </span>
                </div>
                <div className="bank-deposit-item-details">
                  <span className="crypto-admin-mono">{shorten(deposit.txHash, 14, 10)}</span>
                  <time>Confirmations {confirmations}/{requiredConfirmations || 0}{confirmed ? " ✓" : ""}</time>
                </div>
                {requiredConfirmations > 0 && (
                  <div
                    className="crypto-confirm-progress"
                    role="progressbar"
                    aria-label={`${chainLabel} deposit confirmation progress`}
                    aria-valuemin={0}
                    aria-valuemax={requiredConfirmations}
                    aria-valuenow={Math.min(confirmations, requiredConfirmations)}
                  >
                    <span className="crypto-confirm-progress-bar" style={{ width: `${confirmationPercent}%` }} />
                  </div>
                )}
                <div className="bank-deposit-item-actions">
                  <a className="crypto-tx-link" href={cryptoDepositExplorerUrl(deposit.chain, deposit.txHash)} target="_blank" rel="noopener noreferrer">
                    <ExternalLink size={13} /> View on explorer
                  </a>
                  <button className="bank-deposit-secondary" type="button" onClick={() => setExpandedActivity(expandedActivity === Number(deposit.id) ? null : Number(deposit.id))}>
                    <History size={14} /> {expandedActivity === Number(deposit.id) ? "Hide activity" : "Activity"}
                  </button>
                </div>
                {expandedActivity === Number(deposit.id) && <DepositActivity depositId={Number(deposit.id)} enabled />}
              </article>
            );
          })}
        </div>
      )}

      <p className="admin-policy-note" role="note"><ShieldCheck size={13} /> Deposit addresses are unique to your account. Never share them with anyone asking for a payment outside your own activity, and always verify the network before sending.</p>
    </section>
  );
}

export default CustomerCryptoDeposits;
