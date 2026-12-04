// Crypto deposit security hardening (Stage 7).
//
// Pure, dependency-light guards that the deposit service, the watcher and the
// contract tests share. Everything here is side-effect free so it is trivially
// unit-testable and can never itself move money:
//
//   * per-chain on-chain amount sanity caps (catch absurd values before storage),
//   * reorg handling (confirmations can drop; a `confirmed` row reverts to
//     `detected` and can only be credited again after re-confirming),
//   * watcher health assessment (lag / provider errors / stalled pending work),
//   * a secret scanner used by the seed-free guarantee tests.
//
// Nothing in this file holds a key, a seed or a provider credential.

import { CRYPTO_DEPOSIT_CHAIN_META, formatChainAmount, type CryptoDepositChain } from "@shared/crypto-deposits";

// ---------------------------------------------------------------------------
// On-chain amount sanity caps
// ---------------------------------------------------------------------------

/**
 * The largest single payment the service will ever record, in the chain's stored
 * minor unit. These are deliberately generous guardrails — far above any genuine
 * deposit — whose only job is to catch an absurd value (a parser bug, a wrong
 * decimals conversion, a spoofed provider answer) before it reaches the ledger.
 * Anything larger is rejected, never stored and never credited.
 */
export const CRYPTO_DEPOSIT_MAX_SINGLE_DEPOSIT_MINOR: Record<CryptoDepositChain, number> = {
  // 100 BTC (8 decimals).
  BTC: 10_000_000_000,
  // 1,000 ETH at the stored wallet scale (8 decimals).
  ETH: 100_000_000_000,
  // 10,000,000 USDT (6 decimals).
  USDT: 10_000_000_000_000,
};

/** True when `amountMinor` is a positive integer within the chain's safety cap. */
export function isWithinCryptoDepositCap(chain: CryptoDepositChain, amountMinor: number): boolean {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return false;
  return amountMinor <= CRYPTO_DEPOSIT_MAX_SINGLE_DEPOSIT_MINOR[chain];
}

/** Throw when a detected amount is non-positive or above the chain's safety cap. */
export function assertWithinCryptoDepositCap(chain: CryptoDepositChain, amountMinor: number): void {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new Error("The detected amount must be a positive integer in the chain's smallest unit.");
  }
  const cap = CRYPTO_DEPOSIT_MAX_SINGLE_DEPOSIT_MINOR[chain];
  if (amountMinor > cap) {
    const meta = CRYPTO_DEPOSIT_CHAIN_META[chain];
    throw new Error(
      `The detected ${meta.label} amount (${formatChainAmount(chain, amountMinor)}) exceeds the per-payment safety cap of ${formatChainAmount(chain, cap)} and was rejected.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Reorg handling
// ---------------------------------------------------------------------------

export type ConfirmationState = {
  status: string;
  confirmations: number;
  requiredConfirmations: number;
};

export type ConfirmationTransition = {
  /** Confirmation count for the next write (authoritative, may decrease on a reorg). */
  confirmations: number;
  /** The row's next status; only ever `detected` or `confirmed`. */
  status: "detected" | "confirmed";
  /** True when a previously `confirmed` row dropped below its required count. */
  reverted: boolean;
};

/**
 * Decide a deposit's next confirmation state from the provider's *current* view.
 *
 * Unlike a monotonic (`GREATEST`) update, the reported count is authoritative so
 * a reorg — where a block is discarded and confirmations actually fall — is
 * reflected. A row that was `confirmed` but no longer meets its required count
 * reverts to `detected` and cannot be credited again until it re-confirms.
 *
 * Only `detected`/`confirmed` rows are ever passed here: a credited or dismissed
 * deposit is frozen and is never disturbed by this function.
 */
export function computeConfirmationTransition(
  current: ConfirmationState,
  reportedConfirmations: number,
): ConfirmationTransition {
  const reported = Math.max(0, Math.floor(Number(reportedConfirmations) || 0));
  const required = Math.max(0, Math.floor(Number(current.requiredConfirmations) || 0));
  const status: "detected" | "confirmed" = required > 0 && reported >= required ? "confirmed" : "detected";
  return { confirmations: reported, status, reverted: current.status === "confirmed" && status === "detected" };
}

// ---------------------------------------------------------------------------
// Watcher health (monitoring / alerting)
// ---------------------------------------------------------------------------

export type CryptoDepositWatcherState = "ok" | "degraded" | "down" | "disabled";

export type WatcherHealthThresholds = {
  /** A cycle older than this many seconds is flagged as lagging. */
  lagSeconds: number;
  /** A pending (detected/confirmed) deposit older than this is flagged as stalled. */
  stalledPendingHours: number;
};

export const DEFAULT_WATCHER_HEALTH_THRESHOLDS: WatcherHealthThresholds = {
  lagSeconds: 600,
  stalledPendingHours: 6,
};

export type CryptoDepositWatcherHealth = {
  state: CryptoDepositWatcherState;
  /** Seconds since the last completed cycle, or null when it has never run. */
  lagSeconds: number | null;
  alerts: string[];
};

const PROVIDER_URL = /https?:\/\/[^\s"'`)]+/gi;

/**
 * Strip any URL down to its origin. A provider endpoint can carry an API key in
 * its path/query, so an error string is never surfaced to the admin verbatim.
 */
export function redactProviderError(message: string): string {
  return String(message ?? "").replace(PROVIDER_URL, (raw) => {
    try {
      return new URL(raw).origin;
    } catch {
      return "<provider-url>";
    }
  });
}

export type WatcherHealthInput = {
  disabled: boolean;
  /** Epoch ms of the last completed cycle, or null when it has never run. */
  lastCycleAtMs: number | null;
  providerErrors: string[];
  stalledPendingCount: number;
  nowMs: number;
  thresholds?: Partial<WatcherHealthThresholds>;
};

/**
 * Turn a watcher cycle summary into a coarse health verdict plus a list of
 * human-readable alerts. Pure and deterministic so it can be unit-tested and
 * surfaced to the admin without touching a provider.
 */
export function assessCryptoDepositWatcherHealth(input: WatcherHealthInput): CryptoDepositWatcherHealth {
  const thresholds = { ...DEFAULT_WATCHER_HEALTH_THRESHOLDS, ...(input.thresholds ?? {}) };
  if (input.disabled) {
    return { state: "disabled", lagSeconds: null, alerts: ["The crypto deposit watcher is disabled; deposits will not be detected."] };
  }
  const alerts: string[] = [];
  const lagSeconds = input.lastCycleAtMs === null ? null : Math.max(0, Math.round((input.nowMs - input.lastCycleAtMs) / 1000));
  if (lagSeconds === null) {
    alerts.push("The crypto deposit watcher has not completed a cycle yet.");
  } else if (lagSeconds > thresholds.lagSeconds) {
    alerts.push(`The crypto deposit watcher is lagging: its last cycle finished ${lagSeconds}s ago (limit ${thresholds.lagSeconds}s).`);
  }
  if (input.providerErrors.length > 0) {
    const shown = input.providerErrors.slice(0, 3).map(redactProviderError).join("; ");
    const extra = input.providerErrors.length > 3 ? ` (+${input.providerErrors.length - 3} more)` : "";
    alerts.push(`${input.providerErrors.length} provider error(s) in the last cycle: ${shown}${extra}`);
  }
  if (input.stalledPendingCount > 0) {
    alerts.push(`${input.stalledPendingCount} deposit(s) have been pending (detected/confirmed) for over ${thresholds.stalledPendingHours}h.`);
  }
  const veryStale = lagSeconds !== null && lagSeconds > thresholds.lagSeconds * 3;
  const state: CryptoDepositWatcherState = lagSeconds === null || veryStale ? "down" : alerts.length > 0 ? "degraded" : "ok";
  return { state, lagSeconds, alerts };
}

// ---------------------------------------------------------------------------
// Secret scanning (seed-free guarantee)
// ---------------------------------------------------------------------------

export type SecretFinding = { kind: string; snippet: string };

// An extended private key (xprv/yprv/zprv/tprv) in base58.
const EXTENDED_PRIVATE_KEY = /\b[xyzt]prv[1-9A-HJ-NP-Za-km-z]{78,}\b/g;
// A literal 64-hex (or 0x-prefixed) private key assigned to a `privateKey`(or similar) field.
const RAW_PRIVATE_KEY_LITERAL = /\b(?:privateKey|privKey|secretKey)\b\s*[:=]\s*["'`]?(?:0x)?[0-9a-fA-F]{64}["'`]?/g;
// A run of 12+ lower-case words: the shape of a BIP39 mnemonic (12/15/18/21/24 words).
const MNEMONIC_RUN = /\b[a-z]{3,8}(?:[ \t]+[a-z]{3,8}){11,}\b/g;
// An explicit mnemonic/seed-phrase assignment.
const NAMED_SEED = /\b(?:mnemonic|seedPhrase|seed_phrase|recoveryPhrase)\b\s*[:=]\s*["'`][^"'`]{16,}["'`]/gi;

const SCANNERS: Array<{ kind: string; pattern: RegExp }> = [
  { kind: "extended-private-key", pattern: EXTENDED_PRIVATE_KEY },
  { kind: "raw-private-key-literal", pattern: RAW_PRIVATE_KEY_LITERAL },
  { kind: "mnemonic-run", pattern: MNEMONIC_RUN },
  { kind: "named-seed", pattern: NAMED_SEED },
];

/**
 * Scan a string for anything that looks like seed or private-key material.
 * Returns every finding (with a short, non-secret snippet) so a test can fail
 * the build when the seed ever appears in a log, a temp file or the database.
 */
export function findSecretMaterial(text: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const { kind, pattern } of SCANNERS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const snippet = match[0].replace(/\s+/g, " ").slice(0, 24);
      findings.push({ kind, snippet });
      if (match.index === pattern.lastIndex) pattern.lastIndex += 1;
    }
  }
  return findings;
}
