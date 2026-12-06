// Linked external wallets (customer-owned) — shared catalogue.
//
// A customer can link up to three external wallets, one per supported type:
//   BANK     — a bank account they control (identifier: account number/IBAN)
//   CRYPTO   — an on-chain wallet address they control (identifier: address)
//   EWALLET  — a payment app / e-wallet account they control (identifier: handle)
//
// A linked wallet is a READ-ONLY reference. Linking never gives the platform (or
// an administrator) custody of the customer's external funds, and it never lets
// anyone move money out of it. The platform only records the reference so the
// customer can pick it later for their own customer-initiated withdrawal, and so
// an administrator can review it (verify / reject / lock / flag).
//
// This module is dependency-free apart from reusing the crypto address validators
// already shipped for deposits, so it can be imported from the Vite client bundle.

import {
  CRYPTO_DEPOSIT_CHAINS,
  CRYPTO_DEPOSIT_CHAIN_META,
  isValidCryptoAddress,
  normalizeCryptoAddress,
  type CryptoDepositChain,
} from "./crypto-deposits";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const EXTERNAL_WALLET_TYPES = ["BANK", "CRYPTO", "EWALLET"] as const;
export type ExternalWalletType = (typeof EXTERNAL_WALLET_TYPES)[number];

/** The total number of external wallets a single customer may link. */
export const EXTERNAL_WALLET_MAX_PER_CUSTOMER = EXTERNAL_WALLET_TYPES.length;

export function isExternalWalletType(value: unknown): value is ExternalWalletType {
  return (EXTERNAL_WALLET_TYPES as readonly string[]).includes(String(value ?? "").trim().toUpperCase());
}

export function normalizeExternalWalletType(value: unknown): ExternalWalletType {
  const code = String(value ?? "").trim().toUpperCase();
  if (!isExternalWalletType(code)) throw new Error("Only bank, crypto and e-wallet external wallets can be linked.");
  return code;
}

export type ExternalWalletNetworkMeta = { code: string; label: string; hint: string };

/** Networks offered for a crypto external wallet (reuses the deposit chains). */
export const EXTERNAL_WALLET_CRYPTO_NETWORKS: ExternalWalletNetworkMeta[] = CRYPTO_DEPOSIT_CHAINS.map((chain) => ({
  code: chain,
  label: CRYPTO_DEPOSIT_CHAIN_META[chain].label,
  hint: CRYPTO_DEPOSIT_CHAIN_META[chain].addressHint,
}));

export type ExternalWalletTypeMeta = {
  type: ExternalWalletType;
  /** Full label used in both portals. */
  label: string;
  /** Short label for compact rows. */
  shortLabel: string;
  /** One-line description shown to the customer. */
  description: string;
  /** What the customer enters as the wallet identifier. */
  identifierLabel: string;
  identifierHint: string;
  identifierPlaceholder: string;
  /** Label for the optional provider field (bank name / payment provider). */
  providerLabel: string | null;
  providerHint: string | null;
  /** Label for the account/wallet holder name field. */
  holderLabel: string;
  /** True when a network must also be chosen (crypto only). */
  requiresNetwork: boolean;
  /** Selectable networks; empty when the type does not use one. */
  networks: ExternalWalletNetworkMeta[];
};

export const EXTERNAL_WALLET_TYPE_META: Record<ExternalWalletType, ExternalWalletTypeMeta> = {
  BANK: {
    type: "BANK",
    label: "Bank account",
    shortLabel: "Bank",
    description: "A personal or business bank account you control, used only for your own withdrawals.",
    identifierLabel: "Account number or IBAN",
    identifierHint: "Letters, digits, spaces and hyphens only (6–34 characters).",
    identifierPlaceholder: "e.g. GB29NWBK60161331926819",
    providerLabel: "Bank name",
    providerHint: "The bank that holds the account (optional).",
    holderLabel: "Account holder name",
    requiresNetwork: false,
    networks: [],
  },
  CRYPTO: {
    type: "CRYPTO",
    label: "Crypto wallet",
    shortLabel: "Crypto",
    description: "A self-custody or exchange wallet address you control. The platform can never spend from it.",
    identifierLabel: "Wallet address",
    identifierHint: "A valid address on the selected network.",
    identifierPlaceholder: "e.g. 0x… or bc1…",
    providerLabel: null,
    providerHint: null,
    holderLabel: "Wallet owner name",
    requiresNetwork: true,
    networks: EXTERNAL_WALLET_CRYPTO_NETWORKS,
  },
  EWALLET: {
    type: "EWALLET",
    label: "Payment app / e-wallet",
    shortLabel: "E-wallet",
    description: "A payment-app or mobile-money account you control, referenced by the handle you receive on.",
    identifierLabel: "Account handle / phone number",
    identifierHint: "A handle, phone number or email you control (4–64 characters).",
    identifierPlaceholder: "e.g. +1 555 010 0000 or you@email.com",
    providerLabel: "Provider",
    providerHint: "The payment app or network (optional).",
    holderLabel: "Account holder name",
    requiresNetwork: false,
    networks: [],
  },
};

export function externalWalletTypeMeta(type: ExternalWalletType): ExternalWalletTypeMeta {
  return EXTERNAL_WALLET_TYPE_META[type];
}

export function externalWalletTypeLabel(type: ExternalWalletType): string {
  return EXTERNAL_WALLET_TYPE_META[type].label;
}

// ---------------------------------------------------------------------------
// Statuses and audit events
// ---------------------------------------------------------------------------

/**
 * A linked wallet starts `pending_verification`. An administrator reviews it:
 *   verify   → `verified`
 *   reject   → `rejected` (terminal; the customer may re-link the same type later)
 *   lock     → `locked`   (frozen; only an administrator can unlock)
 * A verified or locked wallet can also carry an independent `flagged` marker.
 */
export const EXTERNAL_WALLET_STATUSES = ["pending_verification", "verified", "rejected", "locked"] as const;
export type ExternalWalletStatus = (typeof EXTERNAL_WALLET_STATUSES)[number];

export function isExternalWalletStatus(value: unknown): value is ExternalWalletStatus {
  return (EXTERNAL_WALLET_STATUSES as readonly string[]).includes(String(value ?? "").trim());
}

export const EXTERNAL_WALLET_STATUS_LABELS: Record<ExternalWalletStatus, string> = {
  pending_verification: "Pending verification",
  verified: "Verified",
  rejected: "Rejected",
  locked: "Locked",
};

/** Human labels for the wallet audit trail (shared by both portals). */
export const EXTERNAL_WALLET_EVENT_LABELS: Record<string, string> = {
  linked: "Wallet linked",
  relinked: "Wallet re-linked",
  updated: "Details updated",
  removed: "Wallet removed",
  verified: "Ownership verified",
  rejected: "Link rejected",
  locked: "Wallet locked",
  unlocked: "Wallet unlocked",
  flagged: "Flagged for attention",
  unflagged: "Flag cleared",
  review_note: "Review note added",
};

// ---------------------------------------------------------------------------
// Identifier validation and normalization
// ---------------------------------------------------------------------------

const BANK_IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 -]{4,32}[A-Za-z0-9]$/;
const EWALLET_IDENTIFIER_PATTERN = /^[A-Za-z0-9@._+\- ]{4,64}$/;

export function isValidExternalWalletIdentifier(
  type: ExternalWalletType,
  identifier: unknown,
  network?: unknown,
): boolean {
  const value = String(identifier ?? "").trim();
  if (type === "CRYPTO") {
    const chain = String(network ?? "").trim().toUpperCase();
    if (!(CRYPTO_DEPOSIT_CHAINS as readonly string[]).includes(chain)) return false;
    return isValidCryptoAddress(chain as CryptoDepositChain, value);
  }
  if (type === "BANK") return BANK_IDENTIFIER_PATTERN.test(value);
  return EWALLET_IDENTIFIER_PATTERN.test(value);
}

/**
 * Normalize an identifier for storage and de-duplication. EVM-style crypto
 * addresses are lower-cased; BTC addresses stay case-sensitive.
 */
export function normalizeExternalWalletIdentifier(
  type: ExternalWalletType,
  identifier: unknown,
  network?: unknown,
): string {
  const value = String(identifier ?? "").trim();
  if (type === "CRYPTO") {
    const chain = String(network ?? "").trim().toUpperCase() as CryptoDepositChain;
    return normalizeCryptoAddress(chain, value);
  }
  return value;
}

/** Mask an identifier for display so a full account number is not always shown. */
export function maskExternalWalletIdentifier(type: ExternalWalletType, identifier: unknown): string {
  const value = String(identifier ?? "").trim();
  if (!value) return "";
  if (type === "CRYPTO") return value.length > 14 ? `${value.slice(0, 8)}…${value.slice(-6)}` : value;
  if (value.length <= 6) return value;
  return `${value.slice(0, 3)}…${value.slice(-3)}`;
}
