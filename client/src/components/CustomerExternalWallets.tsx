import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  AlertTriangle,
  ArrowDownToLine,
  Bitcoin,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardCopy,
  History,
  Landmark,
  Lock,
  Plus,
  ShieldCheck,
  Smartphone,
  X,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import {
  EXTERNAL_WALLET_EVENT_LABELS,
  EXTERNAL_WALLET_STATUS_LABELS,
  maskExternalWalletIdentifier,
  type ExternalWalletType,
  type ExternalWalletTypeMeta,
} from "@shared/external-wallets";
import { formatChainAmount, isCryptoDepositChain } from "@shared/crypto-deposits";
import { requestWalletDeposit } from "../deposit-navigation";
import "../external-wallets.css";

const TYPE_ICON: Record<ExternalWalletType, typeof Landmark> = {
  BANK: Landmark,
  CRYPTO: Bitcoin,
  EWALLET: Smartphone,
};

type WalletView = {
  id: number;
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
  createdAt: string | null;
};

function statusClass(status: string): string {
  switch (status) {
    case "verified": return "is-verified";
    case "rejected": return "is-rejected";
    case "locked": return "is-locked";
    default: return "is-pending";
  }
}

type ChainAddressView = {
  chain: string;
  label: string;
  networkLabel: string;
  available: boolean;
  unavailableReason: string | null;
  addressHint: string;
  minimumMinor: number;
  confirmations: number;
  assetType: string;
  address: { address: string } | null;
};

function CopyAddressButton({ value, label }: { value: string; label: string }) {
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
    <button type="button" className="xw-fund-copy" aria-label={`Copy ${label}`} onClick={copy}>
      {copied ? <CheckCircle2 size={13} /> : <ClipboardCopy size={13} />} {copied ? "Copied" : "Copy address"}
    </button>
  );
}

/**
 * Inline "deposit from this wallet" block.
 *
 * Shows the platform's own permanent, watch-only deposit address for the
 * network the linked crypto wallet belongs to, so the customer can send from
 * that wallet with one tap. The customer signs the send — the platform only
 * displays where money may be sent, and can never pull funds from a linked
 * account.
 */
function FundFromLinkedWallet({ chainView, loading }: { chainView: ChainAddressView | null; loading: boolean }) {
  if (loading) return <div className="xw-fund-note" role="status">Loading your deposit address…</div>;
  if (!chainView) return <div className="xw-fund-note">Crypto deposits are not open for this network right now.</div>;
  if (!chainView.available || !chainView.address) {
    return <div className="xw-fund-note">{chainView.unavailableReason || `${chainView.label} deposits are temporarily unavailable.`}</div>;
  }
  const address = chainView.address.address;
  return (
    <div className="xw-fund">
      <span className="xw-fund-title">Fund your account from this wallet</span>
      <div className="xw-fund-row">
        <div className="xw-fund-qr" aria-hidden="true">
          <QRCodeSVG value={address} size={96} level="M" marginSize={2} />
        </div>
        <div className="xw-fund-body">
          <span className="xw-fund-label">Your permanent {chainView.label} deposit address</span>
          <code className="xw-fund-addr">{address}</code>
          <div className="xw-fund-meta">
            <span className="xw-fund-pill">Min <strong>{isCryptoDepositChain(chainView.chain) ? formatChainAmount(chainView.chain, chainView.minimumMinor) : chainView.minimumMinor} {chainView.chain}</strong></span>
            <span className="xw-fund-pill">{chainView.confirmations} confirmations</span>
          </div>
          <CopyAddressButton value={address} label={`${chainView.label} deposit address`} />
        </div>
      </div>
      <p className="xw-fund-hint">Open this <strong>{chainView.label}</strong> wallet and send only {chainView.label} on the <strong>{chainView.networkLabel}</strong> network to the address above. {chainView.addressHint}</p>
    </div>
  );
}

function WalletActivity({ walletId }: { walletId: number }) {
  const events = trpc.customer.externalWalletEvents.useQuery({ walletId });
  if (events.isLoading) return <p className="xw-activity-empty">Loading activity…</p>;
  if (events.isError) return <p className="xw-activity-empty">Activity could not be loaded.</p>;
  const rows = events.data || [];
  if (!rows.length) return <p className="xw-activity-empty">No activity recorded yet.</p>;
  return (
    <ol className="xw-activity">
      {rows.map((event: any) => (
        <li key={event.id}>
          <span className="xw-activity-dot" aria-hidden="true" />
          <div>
            <strong>{EXTERNAL_WALLET_EVENT_LABELS[event.event] || event.event}</strong>
            <small>
              {event.createdAt ? new Date(event.createdAt).toLocaleString() : ""}
              {event.actorType === "admin" ? " · review desk" : event.actorType === "customer" ? " · you" : ""}
            </small>
            {event.detail && <p>{event.detail}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

function LinkWalletForm({ meta, onCancel, onDone }: {
  meta: ExternalWalletTypeMeta;
  onCancel: () => void;
  onDone: () => void;
}) {
  const link = trpc.customer.linkExternalWallet.useMutation({
    onSuccess: () => onDone(),
    onError: (error) => setError(error.message),
  });
  const [identifier, setIdentifier] = useState("");
  const [network, setNetwork] = useState(meta.networks[0]?.code || "");
  const [provider, setProvider] = useState("");
  const [holderName, setHolderName] = useState("");
  const [label, setLabel] = useState("");
  const [error, setError] = useState("");

  const submit = () => {
    setError("");
    if (identifier.trim().length < 4) return setError(`Enter a valid ${meta.identifierLabel.toLowerCase()}.`);
    link.mutate({
      walletType: meta.type,
      identifier: identifier.trim(),
      ...(meta.requiresNetwork ? { network: network as any } : {}),
      ...(meta.providerLabel && provider.trim() ? { provider: provider.trim() } : {}),
      ...(holderName.trim() ? { holderName: holderName.trim() } : {}),
      ...(label.trim() ? { label: label.trim() } : {}),
    });
  };

  return (
    <div className="xw-form" role="group" aria-label={`Link ${meta.label}`}>
      <label>
        {meta.identifierLabel}
        <input
          value={identifier}
          onChange={(event) => setIdentifier(event.target.value)}
          placeholder={meta.identifierPlaceholder}
          autoComplete="off"
        />
        <small>{meta.identifierHint}</small>
      </label>
      {meta.requiresNetwork && (
        <label>
          Network
          <select value={network} onChange={(event) => setNetwork(event.target.value)}>
            {meta.networks.map((entry) => <option key={entry.code} value={entry.code}>{entry.label}</option>)}
          </select>
          <small>Choose the network the address belongs to.</small>
        </label>
      )}
      {meta.providerLabel && (
        <label>
          {meta.providerLabel}
          <input value={provider} onChange={(event) => setProvider(event.target.value)} placeholder={meta.providerHint || ""} autoComplete="off" />
        </label>
      )}
      <label>
        {meta.holderLabel}
        <input value={holderName} onChange={(event) => setHolderName(event.target.value)} placeholder="Name exactly as it appears on the account" autoComplete="off" />
      </label>
      <label>
        Label (optional)
        <input value={label} onChange={(event) => setLabel(event.target.value)} placeholder={`e.g. My ${meta.shortLabel.toLowerCase()}`} autoComplete="off" />
      </label>
      {error && <div className="xw-error" role="alert">{error}</div>}
      <div className="xw-form-actions">
        <button className="primary-button" type="button" disabled={link.isPending} onClick={submit}>
          <Check size={14} /> {link.isPending ? "Linking…" : `Link ${meta.shortLabel.toLowerCase()}`}
        </button>
        <button className="secondary-button" type="button" disabled={link.isPending} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

/**
 * Customer "Link external wallet" panel.
 *
 * Customers link up to three external wallets they own — a bank account, a
 * crypto wallet and a payment-app / e-wallet. Linking records a read-only
 * reference only: the platform can never move money out of a linked wallet, and
 * an administrator can only review the link. Withdrawals remain customer-
 * initiated from the Wallets page as normal.
 */
export function CustomerExternalWallets() {
  const query = trpc.customer.externalWallets.useQuery(undefined, { refetchOnWindowFocus: true });
  // The platform's own permanent, watch-only deposit addresses, so a linked
  // crypto wallet can send straight to the account that owns it.
  const addresses = trpc.customer.cryptoDepositAddresses.useQuery(undefined, { refetchOnWindowFocus: true });
  const remove = trpc.customer.removeExternalWallet.useMutation({
    onSuccess: () => query.refetch(),
    onError: (error) => setFlash(error.message),
  });
  const rename = trpc.customer.updateExternalWalletLabel.useMutation({
    onSuccess: () => { setRenaming(null); query.refetch(); },
    onError: (error) => setFlash(error.message),
  });
  const [openType, setOpenType] = useState<ExternalWalletType | null>(null);
  const [renaming, setRenaming] = useState<number | null>(null);
  const [renameLabel, setRenameLabel] = useState("");
  const [expandId, setExpandId] = useState<number | null>(null);
  const [flash, setFlash] = useState("");

  const data = query.data;
  const types: ExternalWalletTypeMeta[] = (data?.types || []).map((entry: any) => entry as ExternalWalletTypeMeta);
  const enabledByType = new Map<string, boolean>((data?.types || []).map((entry: any) => [entry.type, Boolean(entry.enabled)]));
  const wallets: WalletView[] = (data?.wallets || []) as WalletView[];
  const byType = new Map<string, WalletView>(wallets.map((wallet) => [wallet.walletType, wallet]));
  const max = data?.max ?? 3;
  const chains = (addresses.data?.chains ?? []) as ChainAddressView[];
  const chainByCode = new Map<string, ChainAddressView>(chains.map((entry) => [entry.chain, entry]));

  return (
    <section className="xw-panel" aria-label="Linked external wallets">
      <div className="xw-head">
        <div>
          <div className="eyebrow">External accounts</div>
          <h2>Link external wallet</h2>
          <p>Link up to {max} accounts you own — a bank account, a crypto wallet and a payment app. These are read-only references used for your own withdrawals. The platform can never move money out of them, and no administrator can withdraw from a wallet you link.</p>
        </div>
        <span className="xw-count" aria-label={`${wallets.length} of ${max} linked`}>{wallets.length}/{max} linked</span>
      </div>

      {flash && <div className="xw-flash" role="status">{flash} <button type="button" aria-label="Dismiss" onClick={() => setFlash("")}><X size={13} /></button></div>}

      {query.isLoading && <div className="xw-empty" role="status">Loading linked wallets…</div>}
      {query.isError && <div className="xw-error" role="alert">Linked wallets could not be loaded.</div>}

      <div className="xw-grid">
        {types.map((meta) => {
          const Icon = TYPE_ICON[meta.type];
          const enabled = enabledByType.get(meta.type) !== false;
          const wallet = byType.get(meta.type);
          const chainView = wallet?.network && isCryptoDepositChain(wallet.network) ? (chainByCode.get(wallet.network) ?? null) : null;
          return (
            <article className="xw-card" key={meta.type}>
              <div className="xw-card-top">
                <span className="xw-card-icon"><Icon size={18} /></span>
                <div><strong>{meta.label}</strong><small>{meta.description}</small></div>
              </div>

              {wallet ? (
                <div className="xw-linked">
                  <div className="xw-linked-row">
                    <span className="xw-linked-label">{wallet.label}</span>
                    <span className={`xw-status ${statusClass(wallet.status)}`}>{EXTERNAL_WALLET_STATUS_LABELS[wallet.status as keyof typeof EXTERNAL_WALLET_STATUS_LABELS] || wallet.status}</span>
                  </div>
                  <div className="xw-linked-id">{maskExternalWalletIdentifier(wallet.walletType, wallet.identifier)}</div>
                  <div className="xw-linked-meta">
                    {wallet.network && <span>Network: {wallet.network}</span>}
                    {wallet.provider && <span>{wallet.provider}</span>}
                    {wallet.holderName && <span>{wallet.holderName}</span>}
                  </div>
                  {wallet.flagged && <div className="xw-flag"><AlertTriangle size={13} /> Flagged for review{wallet.flagReason ? `: ${wallet.flagReason}` : ""}</div>}
                  {wallet.status === "rejected" && wallet.reviewNote && <div className="xw-note">Review: {wallet.reviewNote}</div>}
                  {wallet.walletType === "CRYPTO" ? (
                    <FundFromLinkedWallet chainView={chainView} loading={addresses.isLoading} />
                  ) : (
                    <button className="xw-fund-link" type="button" onClick={() => requestWalletDeposit("USD")}>
                      <ArrowDownToLine size={14} /> Deposit to your account
                    </button>
                  )}
                  <div className="xw-linked-actions">
                    {renaming === wallet.id ? (
                      <div className="xw-rename">
                        <input value={renameLabel} onChange={(event) => setRenameLabel(event.target.value)} maxLength={80} aria-label="New wallet label" />
                        <button className="mini-button" type="button" disabled={rename.isPending || !renameLabel.trim()} onClick={() => rename.mutate({ walletId: wallet.id, label: renameLabel.trim() })}>Save</button>
                        <button className="mini-button" type="button" onClick={() => setRenaming(null)}>Cancel</button>
                      </div>
                    ) : (
                      <>
                        <button className="secondary-button" type="button" disabled={wallet.status === "locked"} onClick={() => { setRenaming(wallet.id); setRenameLabel(wallet.label); }}>Rename</button>
                        <button className="secondary-button" type="button" onClick={() => setExpandId(expandId === wallet.id ? null : wallet.id)}><History size={13} /> {expandId === wallet.id ? "Hide" : "Activity"}</button>
                        <button className="secondary-button xw-danger" type="button" disabled={wallet.status === "locked" || remove.isPending} onClick={() => remove.mutate({ walletId: wallet.id })}>Remove</button>
                      </>
                    )}
                  </div>
                  {expandId === wallet.id && <WalletActivity walletId={wallet.id} />}
                </div>
              ) : !enabled ? (
                <div className="xw-paused"><Lock size={14} /> Linking a {meta.label.toLowerCase()} is currently paused.</div>
              ) : openType === meta.type ? (
                <LinkWalletForm meta={meta} onCancel={() => setOpenType(null)} onDone={() => { setOpenType(null); query.refetch(); }} />
              ) : (
                <button className="xw-link-button" type="button" onClick={() => setOpenType(meta.type)}>
                  <Plus size={15} /> Link {meta.shortLabel.toLowerCase()} <ChevronRight size={15} />
                </button>
              )}
            </article>
          );
        })}
      </div>

      <div className="xw-notice">
        <ShieldCheck size={14} />
        <span>For your safety, linked wallets are reviewed before use. They are references only — the platform holds no keys and cannot debit, sweep or withdraw from a linked account.</span>
      </div>
    </section>
  );
}

export default CustomerExternalWallets;
