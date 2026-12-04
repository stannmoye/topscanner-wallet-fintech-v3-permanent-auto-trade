// Crypto deposit catalogue (BTC / ETH / USDT).
//
// This module is shared by the server (validation, defaults, provider wiring) and
// the customer/admin portals (labels, address rendering, minimum-deposit display).
// It is dependency-free so it can be imported from the Vite client bundle.
//
// Everything here is a DEFAULT or a pure validator. The administrator edits the
// live settings (which chains are enabled, the minimum deposit per wallet, the
// confirmation counts, the accepted USDT contract) from the admin portal; those
// edits are stored server-side and take precedence over these defaults.
//
// Nothing in this file moves funds, holds a key, or talks to a network.

// ---------------------------------------------------------------------------
// Chains
// ---------------------------------------------------------------------------

export const CRYPTO_DEPOSIT_CHAINS = ["BTC", "ETH", "USDT"] as const;
export type CryptoDepositChain = (typeof CRYPTO_DEPOSIT_CHAINS)[number];

export function isCryptoDepositChain(value: unknown): value is CryptoDepositChain {
  return (CRYPTO_DEPOSIT_CHAINS as readonly string[]).includes(String(value ?? "").trim().toUpperCase());
}

export function normalizeCryptoDepositChain(value: unknown): CryptoDepositChain {
  const code = String(value ?? "").trim().toUpperCase();
  if (!isCryptoDepositChain(code)) throw new Error("Deposits are supported in BTC, ETH and USDT only.");
  return code;
}

/** `crypto` is a native coin; `token` is an ERC-20 balance whose gas is paid in ETH. */
export type CryptoDepositAssetType = "crypto" | "token";

export type CryptoDepositChainMeta = {
  chain: CryptoDepositChain;
  /** Label used across the admin deposit centre. */
  label: string;
  /** Human description of the network a customer must send on. */
  networkLabel: string;
  assetType: CryptoDepositAssetType;
  /** Currency-registry wallet code the credited amount belongs to. */
  walletCode: string;
  /**
   * Decimals of the smallest unit the platform stores and shows for this chain.
   * It matches the currency-registry wallet scale (BTC 8, ETH 8, USDT 6). Raw
   * on-chain values are converted to this scale before storage, which keeps every
   * amount a safe JavaScript integer — on-chain wei (18) cannot be.
   */
  decimals: number;
  /** Default confirmations before a deposit is treated as settled. */
  defaultConfirmations: number;
  /** Default minimum deposit, in the chain's smallest unit (minor units). */
  defaultMinimumMinor: number;
  /** Quick client/server sanity check for an address on this chain. */
  addressPattern: RegExp;
  /** Quick sanity check for a transaction hash on this chain. */
  transactionPattern: RegExp;
  /** Public block-explorer prefix for a transaction hash (no trailing slash). */
  explorerTransactionBase: string;
  /** Short hint describing the address format, shown to the customer. */
  addressHint: string;
  /** ERC-20 contract address, for token chains only (admin-overridable). */
  tokenContract?: string;
};

/**
 * The canonical mainnet USDT (ERC-20) contract. Only this contract is accepted;
 * any other token sent to a deposit address is ignored. The administrator can
 * replace it for a different deployment from the admin portal.
 */
export const DEFAULT_USDT_CONTRACT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";

const BTC_ADDRESS_PATTERN = /^(bc1[a-z0-9]{25,62}|tb1[a-z0-9]{25,62}|bcrt1[a-z0-9]{25,62}|[13mn2][1-9A-HJ-NP-Za-km-z]{25,39})$/;
const ETH_ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const BTC_TX_PATTERN = /^[0-9a-fA-F]{64}$/;
const EVM_TX_PATTERN = /^0x[0-9a-fA-F]{64}$/;

export const CRYPTO_DEPOSIT_CHAIN_META: Record<CryptoDepositChain, CryptoDepositChainMeta> = {
  BTC: {
    chain: "BTC",
    label: "Bitcoin",
    networkLabel: "Bitcoin network",
    assetType: "crypto",
    walletCode: "BTC",
    decimals: 8,
    defaultConfirmations: 3,
    // 0.00010000 BTC
    defaultMinimumMinor: 10_000,
    addressPattern: BTC_ADDRESS_PATTERN,
    transactionPattern: BTC_TX_PATTERN,
    explorerTransactionBase: "https://mempool.space/tx",
    addressHint: "Bitcoin (BTC) address — bech32 (bc1…) or legacy (1…/3…).",
  },
  ETH: {
    chain: "ETH",
    label: "Ethereum",
    networkLabel: "Ethereum network",
    assetType: "crypto",
    walletCode: "ETH",
    // Stored/shown at the platform wallet scale (gwei-scale, 8 decimals). The
    // watcher converts on-chain wei (18) down to this scale before recording.
    decimals: 8,
    defaultConfirmations: 12,
    // 0.00100000 ETH
    defaultMinimumMinor: 100_000,
    addressPattern: ETH_ADDRESS_PATTERN,
    transactionPattern: EVM_TX_PATTERN,
    explorerTransactionBase: "https://etherscan.io/tx",
    addressHint: "Ethereum (ETH) address — 0x followed by 40 hex characters.",
  },
  USDT: {
    chain: "USDT",
    label: "USDT (ERC-20)",
    networkLabel: "Ethereum network (ERC-20)",
    assetType: "token",
    walletCode: "USDT",
    decimals: 6,
    defaultConfirmations: 12,
    // 1.000000 USDT
    defaultMinimumMinor: 1_000_000,
    addressPattern: ETH_ADDRESS_PATTERN,
    transactionPattern: EVM_TX_PATTERN,
    explorerTransactionBase: "https://etherscan.io/tx",
    addressHint: "USDT on Ethereum — send to your ETH (0x…) address on the ERC-20 network only.",
    tokenContract: DEFAULT_USDT_CONTRACT,
  },
};

export function getCryptoDepositChainMeta(chain: CryptoDepositChain): CryptoDepositChainMeta {
  return CRYPTO_DEPOSIT_CHAIN_META[chain];
}

export function cryptoDepositChainLabel(chain: CryptoDepositChain): string {
  return CRYPTO_DEPOSIT_CHAIN_META[chain].label;
}

// ---------------------------------------------------------------------------
// Statuses and audit events
// ---------------------------------------------------------------------------

/**
 * A detected deposit moves `detected → confirmed`, then the administrator either
 * credits it (`credited`) or dismisses it (`dismissed`). Nothing auto-credits.
 */
export const CRYPTO_DEPOSIT_STATUSES = ["detected", "confirmed", "credited", "dismissed"] as const;
export type CryptoDepositStatus = (typeof CRYPTO_DEPOSIT_STATUSES)[number];

export function isCryptoDepositStatus(value: unknown): value is CryptoDepositStatus {
  return (CRYPTO_DEPOSIT_STATUSES as readonly string[]).includes(String(value ?? "").trim());
}

/** Human labels for the deposit audit-trail events (shared by both portals). */
export const CRYPTO_DEPOSIT_EVENT_LABELS: Record<string, string> = {
  detected: "Payment detected on-chain",
  confirmed: "Reached the required confirmations",
  unconfirmed: "Confirmations dropped (reorg); awaiting re-confirmation",
  settings_changed: "Deposit settings changed",
  address_issued: "Deposit address issued",
  credit_requested: "Credit requested",
  credited: "Credited to wallet",
  dismissed: "Dismissed",
};

// ---------------------------------------------------------------------------
// Address, transaction and amount validators
// ---------------------------------------------------------------------------

export function isValidCryptoAddress(chain: CryptoDepositChain, address: unknown): boolean {
  return CRYPTO_DEPOSIT_CHAIN_META[chain].addressPattern.test(String(address ?? "").trim());
}

/** EVM addresses are lower-cased for storage; BTC addresses are case-sensitive. */
export function normalizeCryptoAddress(chain: CryptoDepositChain, address: unknown): string {
  const value = String(address ?? "").trim();
  return CRYPTO_DEPOSIT_CHAIN_META[chain].assetType === "crypto" && chain === "BTC" ? value : value.toLowerCase();
}

export function isValidCryptoTxHash(chain: CryptoDepositChain, hash: unknown): boolean {
  return CRYPTO_DEPOSIT_CHAIN_META[chain].transactionPattern.test(String(hash ?? "").trim());
}

export function cryptoDepositExplorerUrl(chain: CryptoDepositChain, txHash: string): string {
  return `${CRYPTO_DEPOSIT_CHAIN_META[chain].explorerTransactionBase}/${String(txHash).trim()}`;
}

/**
 * Format an integer amount in the chain's smallest unit as a human decimal
 * string, using integer string maths so no floating-point rounding is involved
 * (e.g. 10_000 sats BTC → "0.0001").
 */
export function formatChainAmount(chain: CryptoDepositChain, minorUnits: number): string {
  if (!Number.isSafeInteger(minorUnits)) throw new Error("Amount must be a safe integer in minor units.");
  const { decimals } = CRYPTO_DEPOSIT_CHAIN_META[chain];
  const negative = minorUnits < 0;
  const digits = Math.abs(minorUnits).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = decimals > 0 ? digits.slice(digits.length - decimals).replace(/0+$/, "") : "";
  const text = fraction ? `${whole}.${fraction}` : whole;
  return negative ? `-${text}` : text;
}

/**
 * Parse a human decimal string into an integer amount in the chain's smallest
 * unit. Returns `null` (never throws) when the value is malformed or would not
 * fit a safe integer, so a caller always fails closed.
 */
export function parseChainAmount(chain: CryptoDepositChain, value: unknown): number | null {
  const text = String(value ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const { decimals } = CRYPTO_DEPOSIT_CHAIN_META[chain];
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > decimals) return null;
  const padded = (fraction + "0".repeat(decimals)).slice(0, decimals);
  const minor = Number(`${whole}${padded}`);
  return Number.isSafeInteger(minor) ? minor : null;
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

export type CryptoCsvColumn = { key: string; label: string };

/**
 * Serialize deposit rows to CSV. Escaping is shared so the customer and admin
 * portals export byte-identical files for the same data.
 */
export function cryptoDepositsToCsv(rows: Array<Record<string, unknown>>, columns: CryptoCsvColumn[]): string {
  const escape = (value: unknown): string => {
    const text = value == null ? "" : String(value);
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const header = columns.map((column) => escape(column.label)).join(",");
  const body = rows.map((row) => columns.map((column) => escape(row[column.key])).join(",")).join("\r\n");
  return `${header}\r\n${body}`;
}
