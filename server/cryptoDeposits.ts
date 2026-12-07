// Crypto deposits (BTC / ETH / USDT).
//
// Customers deposit crypto to a permanent, per-customer address the platform
// derives from a watch-only public key (xpub). This module owns the durable
// schema and the administrator-editable settings. It holds NO private key and NO
// seed — it can create addresses but can never spend.
//
// Everything here is additive and idempotent, mirroring the bank-transfer deposit
// module (`server/bankDeposits.ts`): the tables are provisioned by a memoized
// `CREATE TABLE IF NOT EXISTS` helper (so they also exist on hosts that run only
// the guarded main migrations) and are accessed through the shared raw pool.
//
// Detection, crediting and sweeping are implemented in later stages. A detected
// deposit never auto-credits: the administrator credits it manually through the
// authoritative `adjustCustomerBalance` ledger path.

import {
  adjustCustomerBalance,
  createNotification,
  getAppSetting,
  getRawDbPool,
  listCurrencies,
  setAppSetting,
} from "./db";
import {
  CRYPTO_DEPOSIT_CHAIN_META,
  CRYPTO_DEPOSIT_CHAINS,
  DEFAULT_USDT_CONTRACT,
  formatChainAmount,
  normalizeCryptoDepositChain,
  type CryptoDepositAssetType,
  type CryptoDepositChain,
  type CryptoDepositStatus,
} from "@shared/crypto-deposits";
import { isEmailAdminConfigured, sendEmail } from "./emailAdmin";
import {
  deriveAddressFromBundle,
  getWatchOnlyBundle,
  nextDerivationIndex,
} from "./cryptoDepositsWatchOnly";
import { assertWithinCryptoDepositCap, computeConfirmationTransition } from "./cryptoDepositsSecurity";

/** The shared raw MySQL pool returned by {@link requirePool}. */
type CryptoDepositPool = Awaited<ReturnType<typeof requirePool>>;

// ---------------------------------------------------------------------------
// Administrator settings (stored via getAppSetting/setAppSetting)
// ---------------------------------------------------------------------------

/** JSON map of chain → boolean: which chains are offered to customers. */
export const CRYPTO_DEPOSIT_CHAINS_ENABLED_KEY = "cryptodeposit.chainsEnabled";
/** JSON map of chain → minimum deposit in the chain's minor units. */
export const CRYPTO_DEPOSIT_MINIMUMS_KEY = "cryptodeposit.minimums";
/** JSON map of chain → confirmations required before a deposit is settled. */
export const CRYPTO_DEPOSIT_CONFIRMATIONS_KEY = "cryptodeposit.confirmations";
/** The single ERC-20 USDT contract accepted; every other token is ignored. */
export const CRYPTO_DEPOSIT_USDT_CONTRACT_KEY = "cryptodeposit.usdtContract";
/** JSON watch policy (poll cadence for active vs quiet addresses). */
export const CRYPTO_DEPOSIT_WATCH_POLICY_KEY = "cryptodeposit.watchPolicy";

// ---------------------------------------------------------------------------
// Additive schema
// ---------------------------------------------------------------------------

const CREATE_ADDRESSES_TABLE_SQL = `CREATE TABLE IF NOT EXISTS crypto_deposit_addresses (
  id int NOT NULL AUTO_INCREMENT,
  userId int NOT NULL,
  chain varchar(8) NOT NULL,
  derivationIndex int NOT NULL,
  address varchar(120) NOT NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY crypto_deposit_addresses_user_chain (userId, chain),
  UNIQUE KEY crypto_deposit_addresses_chain_address (chain, address),
  KEY crypto_deposit_addresses_chain_index (chain, derivationIndex)
) ENGINE=InnoDB`;

const CREATE_DERIVATION_COUNTERS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS crypto_deposit_derivation_counters (
  chain varchar(8) NOT NULL,
  nextIndex int NOT NULL DEFAULT 0,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (chain)
) ENGINE=InnoDB`;

const CREATE_DEPOSITS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS crypto_deposits (
  id int NOT NULL AUTO_INCREMENT,
  userId int NOT NULL,
  chain varchar(8) NOT NULL,
  address varchar(120) NOT NULL,
  txHash varchar(80) NOT NULL,
  logIndex int NOT NULL DEFAULT 0,
  amountMinor bigint NOT NULL,
  confirmations int NOT NULL DEFAULT 0,
  requiredConfirmations int NOT NULL DEFAULT 0,
  blockNumber bigint NULL,
  fromAddress varchar(120) NULL,
  tokenContract varchar(80) NULL,
  status varchar(16) NOT NULL DEFAULT 'detected',
  detectedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  confirmedAt timestamp NULL,
  creditedAt timestamp NULL,
  creditedBy int NULL,
  creditedLedgerId int NULL,
  creditedUsdMinor bigint NULL,
  dismissedAt timestamp NULL,
  dismissedBy int NULL,
  note varchar(500) NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY crypto_deposits_chain_tx_log (chain, txHash, logIndex),
  KEY crypto_deposits_status_idx (status, id),
  KEY crypto_deposits_user_idx (userId, id),
  KEY crypto_deposits_address_idx (chain, address, id)
) ENGINE=InnoDB`;

const CREATE_AUDIT_TABLE_SQL = `CREATE TABLE IF NOT EXISTS crypto_deposit_audit_events (
  id int NOT NULL AUTO_INCREMENT,
  depositId int NULL,
  userId int NULL,
  actorType varchar(16) NOT NULL,
  actorId int NULL,
  event varchar(40) NOT NULL,
  detail varchar(1000) NULL,
  metadataJson text NULL,
  createdAt timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY crypto_deposit_audit_events_deposit (depositId, id),
  KEY crypto_deposit_audit_events_event (event, id)
) ENGINE=InnoDB`;

let cryptoDepositSchemaReady: Promise<void> | null = null;

/** Idempotently ensure the additive crypto-deposit tables exist (memoized). */
export function ensureCryptoDepositSchema(): Promise<void> {
  if (cryptoDepositSchemaReady) return cryptoDepositSchemaReady;
  cryptoDepositSchemaReady = (async () => {
    try {
      if (!process.env.DATABASE_URL) return;
      const pool = await getRawDbPool();
      if (!pool) return;
      await pool.query(CREATE_ADDRESSES_TABLE_SQL);
      await pool.query(CREATE_DERIVATION_COUNTERS_TABLE_SQL);
      await pool.query(CREATE_DEPOSITS_TABLE_SQL);
      await pool.query(CREATE_AUDIT_TABLE_SQL);
      console.log("[CryptoDeposits] Ensured crypto deposit schema.");
    } catch (error) {
      cryptoDepositSchemaReady = null;
      console.error("[CryptoDeposits] Failed to ensure schema:", error instanceof Error ? error.message : "UnknownError");
    }
  })();
  return cryptoDepositSchemaReady;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

/** Ensure the additive schema exists, then return the shared raw pool. */
async function requirePool() {
  await ensureCryptoDepositSchema();
  const pool = await getRawDbPool();
  if (!pool) throw new Error("Database is not available");
  return pool;
}

function asTimestamp(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function isDuplicateKeyError(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code;
  return code === "ER_DUP_ENTRY" || code === "ER_DUP_KEY";
}

function parseJsonSetting<T>(raw: string | null | undefined, fallback: T): T {
  if (raw == null) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

function requireAdminId(adminId: number): number {
  if (!Number.isSafeInteger(adminId) || adminId <= 0) throw new Error("A valid administrator account is required.");
  return adminId;
}

function requireCustomerId(userId: number): number {
  if (!Number.isSafeInteger(userId) || userId <= 0) throw new Error("A valid customer account is required.");
  return userId;
}

/**
 * Best-effort audit event. A failure to record an event must never roll back the
 * deposit operation that triggered it, so this never throws.
 */
async function recordCryptoDepositEvent(
  depositId: number | null,
  userId: number | null,
  actorType: "customer" | "admin" | "system",
  actorId: number | null,
  event: string,
  detail?: string | null,
): Promise<void> {
  try {
    const pool = await requirePool();
    await pool.query(
      "INSERT INTO crypto_deposit_audit_events (depositId, userId, actorType, actorId, event, detail) VALUES (?, ?, ?, ?, ?, ?)",
      [depositId, userId, actorType, actorId, event, detail ? String(detail).slice(0, 1000) : null],
    );
  } catch (error) {
    console.error("[CryptoDeposits] Audit event could not be recorded:", error instanceof Error ? error.name : "UnknownError");
  }
}

// ---------------------------------------------------------------------------
// Administrator settings (chains, minimum per wallet, confirmations, contract,
// watcher poll policy). Every value is admin-owned; nothing is hard-coded in UI.
// ---------------------------------------------------------------------------

export type CryptoDepositWatchPolicy = {
  /** Poll cadence for addresses with recent activity, in seconds. */
  activeIntervalSeconds: number;
  /** Poll cadence for quiet/older addresses, in seconds. */
  quietIntervalSeconds: number;
  /** How long an address is treated as "active" after its last payment, in hours. */
  quietAfterHours: number;
};

export const DEFAULT_CRYPTO_DEPOSIT_WATCH_POLICY: CryptoDepositWatchPolicy = {
  activeIntervalSeconds: 60,
  quietIntervalSeconds: 900,
  quietAfterHours: 24,
};

export type CryptoDepositChainSetting = {
  chain: CryptoDepositChain;
  label: string;
  networkLabel: string;
  assetType: CryptoDepositAssetType;
  walletCode: string;
  /** On-chain smallest-unit decimals (satoshi 8, wei 18, USDT 6). */
  decimals: number;
  enabled: boolean;
  /** Minimum accepted deposit, in the chain's on-chain minor units. */
  minimumMinor: number;
  confirmations: number;
  addressHint: string;
  explorerTransactionBase: string;
  /** ERC-20 contract accepted for token chains, admin-overridable. */
  tokenContract?: string;
};

export type CryptoDepositSettings = {
  chains: CryptoDepositChainSetting[];
  usdtContract: string;
  watchPolicy: CryptoDepositWatchPolicy;
};

/** The merged settings (persisted values over the shared-model defaults). */
export async function getCryptoDepositSettings(): Promise<CryptoDepositSettings> {
  const [enabledRaw, minsRaw, confRaw, contractRaw, policyRaw] = await Promise.all([
    getAppSetting(CRYPTO_DEPOSIT_CHAINS_ENABLED_KEY),
    getAppSetting(CRYPTO_DEPOSIT_MINIMUMS_KEY),
    getAppSetting(CRYPTO_DEPOSIT_CONFIRMATIONS_KEY),
    getAppSetting(CRYPTO_DEPOSIT_USDT_CONTRACT_KEY),
    getAppSetting(CRYPTO_DEPOSIT_WATCH_POLICY_KEY),
  ]);
  const enabled = parseJsonSetting<Partial<Record<CryptoDepositChain, boolean>>>(enabledRaw, {});
  const mins = parseJsonSetting<Partial<Record<CryptoDepositChain, number>>>(minsRaw, {});
  const confs = parseJsonSetting<Partial<Record<CryptoDepositChain, number>>>(confRaw, {});
  const policy = { ...DEFAULT_CRYPTO_DEPOSIT_WATCH_POLICY, ...parseJsonSetting<Partial<CryptoDepositWatchPolicy>>(policyRaw, {}) };
  const trimmedContract = String(contractRaw ?? "").trim();
  const usdtContract = /^0x[0-9a-fA-F]{40}$/.test(trimmedContract) ? trimmedContract : DEFAULT_USDT_CONTRACT;
  const chains: CryptoDepositChainSetting[] = CRYPTO_DEPOSIT_CHAINS.map((chain) => {
    const meta = CRYPTO_DEPOSIT_CHAIN_META[chain];
    const min = Number(mins[chain]);
    const conf = Number(confs[chain]);
    return {
      chain,
      label: meta.label,
      networkLabel: meta.networkLabel,
      assetType: meta.assetType,
      walletCode: meta.walletCode,
      decimals: meta.decimals,
      // A chain is opt-in: it is exposed only after the administrator enables it.
      enabled: enabled[chain] === true,
      minimumMinor: Number.isSafeInteger(min) && min > 0 ? min : meta.defaultMinimumMinor,
      confirmations: Number.isSafeInteger(conf) && conf > 0 ? conf : meta.defaultConfirmations,
      addressHint: meta.addressHint,
      explorerTransactionBase: meta.explorerTransactionBase,
      tokenContract: chain === "USDT" ? usdtContract : undefined,
    };
  });
  return { chains, usdtContract, watchPolicy: policy };
}

export type SaveCryptoDepositSettingsInput = {
  chains?: Partial<Record<CryptoDepositChain, { enabled?: boolean; minimumMinor?: number; confirmations?: number }>>;
  usdtContract?: string;
  watchPolicy?: Partial<CryptoDepositWatchPolicy>;
};

/** Validate and persist the admin-owned deposit settings. */
export async function saveCryptoDepositSettings(adminId: number, input: SaveCryptoDepositSettingsInput) {
  requireAdminId(adminId);
  const current = await getCryptoDepositSettings();
  const enabled: Partial<Record<CryptoDepositChain, boolean>> = {};
  const mins: Partial<Record<CryptoDepositChain, number>> = {};
  const confs: Partial<Record<CryptoDepositChain, number>> = {};
  for (const entry of current.chains) {
    let enabledValue = entry.enabled;
    let minimumMinor = entry.minimumMinor;
    let confirmations = entry.confirmations;
    const patch = input.chains?.[entry.chain];
    if (patch) {
      if (patch.enabled !== undefined) enabledValue = patch.enabled === true;
      if (patch.minimumMinor !== undefined) {
        const value = Number(patch.minimumMinor);
        if (!Number.isSafeInteger(value) || value <= 0) {
          throw new Error(`The minimum ${entry.label} deposit must be a positive amount in the chain's smallest unit.`);
        }
        minimumMinor = value;
      }
      if (patch.confirmations !== undefined) {
        const value = Number(patch.confirmations);
        if (!Number.isSafeInteger(value) || value < 1 || value > 100) {
          throw new Error(`The ${entry.label} confirmation count must be between 1 and 100.`);
        }
        confirmations = value;
      }
    }
    enabled[entry.chain] = enabledValue;
    mins[entry.chain] = minimumMinor;
    confs[entry.chain] = confirmations;
  }
  let usdtContract = current.usdtContract;
  if (input.usdtContract !== undefined) {
    const contract = String(input.usdtContract).trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(contract)) throw new Error("The USDT contract must be a 0x address.");
    usdtContract = contract;
  }
  const policy = { ...current.watchPolicy };
  if (input.watchPolicy) {
    if (input.watchPolicy.activeIntervalSeconds !== undefined) {
      const value = Number(input.watchPolicy.activeIntervalSeconds);
      if (!Number.isSafeInteger(value) || value < 15 || value > 86_400) throw new Error("The active poll interval must be between 15 and 86400 seconds.");
      policy.activeIntervalSeconds = value;
    }
    if (input.watchPolicy.quietIntervalSeconds !== undefined) {
      const value = Number(input.watchPolicy.quietIntervalSeconds);
      if (!Number.isSafeInteger(value) || value < 60 || value > 604_800) throw new Error("The quiet poll interval must be between 60 and 604800 seconds.");
      policy.quietIntervalSeconds = value;
    }
    if (input.watchPolicy.quietAfterHours !== undefined) {
      const value = Number(input.watchPolicy.quietAfterHours);
      if (!Number.isSafeInteger(value) || value < 1 || value > 8_760) throw new Error("The quiet window must be between 1 and 8760 hours.");
      policy.quietAfterHours = value;
    }
  }
  if (policy.quietIntervalSeconds < policy.activeIntervalSeconds) {
    throw new Error("The quiet poll interval must be at least the active interval.");
  }
  await setAppSetting(CRYPTO_DEPOSIT_CHAINS_ENABLED_KEY, JSON.stringify(enabled), adminId);
  await setAppSetting(CRYPTO_DEPOSIT_MINIMUMS_KEY, JSON.stringify(mins), adminId);
  await setAppSetting(CRYPTO_DEPOSIT_CONFIRMATIONS_KEY, JSON.stringify(confs), adminId);
  if (input.usdtContract !== undefined) await setAppSetting(CRYPTO_DEPOSIT_USDT_CONTRACT_KEY, usdtContract, adminId);
  if (input.watchPolicy !== undefined) await setAppSetting(CRYPTO_DEPOSIT_WATCH_POLICY_KEY, JSON.stringify(policy), adminId);
  await recordCryptoDepositEvent(null, null, "admin", adminId, "settings_changed", "Crypto deposit settings updated.");
  return getCryptoDepositSettings();
}

// ---------------------------------------------------------------------------
// Permanent, per-customer deposit addresses (watch-only)
// ---------------------------------------------------------------------------

export type CryptoDepositAddressRow = {
  id: number;
  userId: number;
  chain: CryptoDepositChain;
  derivationIndex: number;
  address: string;
  createdAt: string | null;
};

function mapAddressRow(row: any): CryptoDepositAddressRow {
  return {
    id: Number(row.id),
    userId: Number(row.userId),
    chain: normalizeCryptoDepositChain(row.chain),
    derivationIndex: Number(row.derivationIndex),
    address: String(row.address ?? ""),
    createdAt: asTimestamp(row.createdAt),
  };
}

async function readAddressRow(pool: CryptoDepositPool, userId: number, chain: CryptoDepositChain): Promise<CryptoDepositAddressRow | null> {
  const [rows] = await pool.query<any[]>(
    "SELECT * FROM crypto_deposit_addresses WHERE userId = ? AND chain = ? LIMIT 1",
    [userId, chain],
  );
  const row = (rows as any[])[0];
  return row ? mapAddressRow(row) : null;
}

// Address exhaustion guard: a customer normally needs one address per chain, so
// this only ever bites runaway/abusive callers. It is deliberately generous.
const ADDRESS_CREATE_WINDOW_MS = 10 * 60_000;
const ADDRESS_CREATE_MAX = 30;
const addressCreateBuckets = new Map<number, { count: number; resetAt: number }>();

function enforceAddressCreationRate(userId: number): void {
  const now = Date.now();
  const bucket = addressCreateBuckets.get(userId);
  if (!bucket || bucket.resetAt <= now) {
    addressCreateBuckets.set(userId, { count: 1, resetAt: now + ADDRESS_CREATE_WINDOW_MS });
    return;
  }
  bucket.count += 1;
  if (addressCreateBuckets.size > 50_000) {
    const oldest = addressCreateBuckets.keys().next().value;
    if (oldest !== undefined && oldest !== userId) addressCreateBuckets.delete(oldest);
  }
  if (bucket.count > ADDRESS_CREATE_MAX) {
    throw new Error("Too many deposit-address requests. Please wait a few minutes and try again.");
  }
}

/**
 * Return the customer's permanent address for a chain, creating it exactly once.
 *
 * Idempotent: the `UNIQUE(userId, chain)` index means a retry — or two
 * concurrent callers — can never mint a second address for the same customer
 * and chain; the losing insert simply reads back the row that won.
 */
export async function getOrCreateCryptoDepositAddress(userId: number, chainInput: CryptoDepositChain | string): Promise<CryptoDepositAddressRow> {
  requireCustomerId(userId);
  const chain = normalizeCryptoDepositChain(chainInput);
  const pool = await requirePool();
  const existing = await readAddressRow(pool, userId, chain);
  if (existing) return existing;
  enforceAddressCreationRate(userId);
  const bundle = getWatchOnlyBundle();
  const derivationIndex = await nextDerivationIndex(chain);
  const address = deriveAddressFromBundle(bundle, chain, derivationIndex);
  try {
    await pool.query(
      "INSERT INTO crypto_deposit_addresses (userId, chain, derivationIndex, address) VALUES (?, ?, ?, ?)",
      [userId, chain, derivationIndex, address],
    );
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const raced = await readAddressRow(pool, userId, chain);
    if (raced) return raced;
    throw error;
  }
  await recordCryptoDepositEvent(null, userId, "system", null, "address_issued", `${chain} deposit address issued.`);
  const created = await readAddressRow(pool, userId, chain);
  if (!created) throw new Error("The deposit address could not be read after creation.");
  return created;
}

export type CustomerCryptoDepositChainView = CryptoDepositChainSetting & {
  address: { address: string; derivationIndex: number; createdAt: string | null } | null;
  /** True when the address is ready to receive; false when disabled/unavailable. */
  available: boolean;
  /** Why the address is unavailable, when it is. */
  unavailableReason: string | null;
};

/**
 * Everything the customer deposit page needs: for each enabled chain, the
 * permanent address (created on first view) plus the minimum and the number of
 * confirmations still required. Disabled chains are returned without an address.
 */
export async function listCustomerCryptoDepositAddresses(userId: number): Promise<{ chains: CustomerCryptoDepositChainView[] }> {
  requireCustomerId(userId);
  const settings = await getCryptoDepositSettings();
  const chains: CustomerCryptoDepositChainView[] = [];
  for (const entry of settings.chains) {
    if (!entry.enabled) {
      chains.push({ ...entry, address: null, available: false, unavailableReason: "This wallet is not currently open for crypto deposits." });
      continue;
    }
    try {
      const row = await getOrCreateCryptoDepositAddress(userId, entry.chain);
      chains.push({
        ...entry,
        address: { address: row.address, derivationIndex: row.derivationIndex, createdAt: row.createdAt },
        available: true,
        unavailableReason: null,
      });
    } catch (error) {
      chains.push({
        ...entry,
        address: null,
        available: false,
        unavailableReason: error instanceof Error ? error.message : "The deposit address is temporarily unavailable.",
      });
    }
  }
  return { chains };
}

// ---------------------------------------------------------------------------
// Detected deposits (recorded by the watcher, or logged by an administrator)
// ---------------------------------------------------------------------------

export type CryptoDepositRow = {
  id: number;
  userId: number;
  chain: CryptoDepositChain;
  address: string;
  txHash: string;
  logIndex: number;
  amountMinor: number;
  confirmations: number;
  requiredConfirmations: number;
  blockNumber: number | null;
  fromAddress: string | null;
  tokenContract: string | null;
  status: CryptoDepositStatus;
  detectedAt: string | null;
  confirmedAt: string | null;
  creditedAt: string | null;
  creditedBy: number | null;
  creditedLedgerId: number | null;
  creditedUsdMinor: number | null;
  dismissedAt: string | null;
  note: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

function mapCryptoDepositRow(row: any): CryptoDepositRow {
  return {
    id: Number(row.id),
    userId: Number(row.userId),
    chain: normalizeCryptoDepositChain(row.chain),
    address: String(row.address ?? ""),
    txHash: String(row.txHash ?? ""),
    logIndex: Number(row.logIndex ?? 0),
    amountMinor: Number(row.amountMinor ?? 0),
    confirmations: Number(row.confirmations ?? 0),
    requiredConfirmations: Number(row.requiredConfirmations ?? 0),
    blockNumber: row.blockNumber == null ? null : Number(row.blockNumber),
    fromAddress: row.fromAddress == null ? null : String(row.fromAddress),
    tokenContract: row.tokenContract == null ? null : String(row.tokenContract),
    status: String(row.status ?? "detected") as CryptoDepositStatus,
    detectedAt: asTimestamp(row.detectedAt),
    confirmedAt: asTimestamp(row.confirmedAt),
    creditedAt: asTimestamp(row.creditedAt),
    creditedBy: row.creditedBy == null ? null : Number(row.creditedBy),
    creditedLedgerId: row.creditedLedgerId == null ? null : Number(row.creditedLedgerId),
    creditedUsdMinor: row.creditedUsdMinor == null ? null : Number(row.creditedUsdMinor),
    dismissedAt: asTimestamp(row.dismissedAt),
    note: row.note == null ? null : String(row.note),
    createdAt: asTimestamp(row.createdAt),
    updatedAt: asTimestamp(row.updatedAt),
  };
}

export type RecordCryptoDepositInput = {
  userId: number;
  chain: CryptoDepositChain | string;
  txHash: string;
  logIndex?: number;
  amountMinor: number;
  confirmations?: number;
  blockNumber?: number;
  fromAddress?: string;
  tokenContract?: string;
};

/**
 * Idempotently record an on-chain payment against a customer's stored address.
 *
 * The `UNIQUE(chain, txHash, logIndex)` index is the dedupe guard: the same
 * payment can never be recorded twice, so it can never be credited twice. A
 * token payment is accepted only for the configured USDT contract — any other
 * ERC-20 sent to the address is ignored.
 */
export async function recordCryptoDeposit(input: RecordCryptoDepositInput): Promise<{ deposit: CryptoDepositRow; created: boolean }> {
  requireCustomerId(input.userId);
  const chain = normalizeCryptoDepositChain(input.chain);
  const meta = CRYPTO_DEPOSIT_CHAIN_META[chain];
  const txHash = String(input.txHash ?? "").trim();
  if (!meta.transactionPattern.test(txHash)) throw new Error(`That is not a valid ${meta.label} transaction hash.`);
  const amountMinor = Number(input.amountMinor);
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new Error("The detected amount must be a positive integer in the chain's smallest unit.");
  // On-chain sanity cap (Stage 7): an absurd value is rejected before it is ever stored.
  assertWithinCryptoDepositCap(chain, amountMinor);
  const logIndex = input.logIndex === undefined ? 0 : Number(input.logIndex);
  if (!Number.isSafeInteger(logIndex) || logIndex < 0) throw new Error("The token log index must be a non-negative integer.");
  const pool = await requirePool();
  const address = await readAddressRow(pool, input.userId, chain);
  if (!address) throw new Error(`This customer has no ${meta.label} deposit address.`);
  let tokenContract: string | null = null;
  if (meta.assetType === "token") {
    const settings = await getCryptoDepositSettings();
    const expected = settings.usdtContract.toLowerCase();
    const provided = String(input.tokenContract ?? settings.usdtContract).trim().toLowerCase();
    if (provided !== expected) throw new Error("Only the configured USDT contract is accepted; other tokens are ignored.");
    tokenContract = settings.usdtContract;
  }
  const confirmations = Math.max(0, Math.floor(Number(input.confirmations) || 0));
  try {
    await pool.query(
      `INSERT INTO crypto_deposits
        (userId, chain, address, txHash, logIndex, amountMinor, confirmations, requiredConfirmations, blockNumber, fromAddress, tokenContract, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'detected')`,
      [
        input.userId,
        chain,
        address.address,
        txHash,
        logIndex,
        amountMinor,
        confirmations,
        meta.defaultConfirmations,
        input.blockNumber == null ? null : Number(input.blockNumber),
        input.fromAddress == null ? null : String(input.fromAddress).slice(0, 120),
        tokenContract,
      ],
    );
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
    const [existingRows] = await pool.query<any[]>(
      "SELECT * FROM crypto_deposits WHERE chain = ? AND txHash = ? AND logIndex = ? LIMIT 1",
      [chain, txHash, logIndex],
    );
    const existing = (existingRows as any[])[0];
    if (!existing) throw error;
    return { deposit: mapCryptoDepositRow(existing), created: false };
  }
  const [rows] = await pool.query<any[]>(
    "SELECT * FROM crypto_deposits WHERE chain = ? AND txHash = ? AND logIndex = ? LIMIT 1",
    [chain, txHash, logIndex],
  );
  const deposit = mapCryptoDepositRow((rows as any[])[0]);
  await recordCryptoDepositEvent(deposit.id, deposit.userId, "system", null, "detected", `${deposit.chain} payment detected.`);
  return { deposit, created: true };
}

export type CryptoDepositConfirmationUpdate = {
  txHash: string;
  logIndex: number;
  confirmations: number;
  blockNumber: number | null;
};

/**
 * Apply the provider's *current* confirmation view to already-recorded payments.
 *
 * The reported count is authoritative, so this handles **reorgs**: if a block is
 * discarded and a `confirmed` payment falls back below its `requiredConfirmations`
 * it reverts to `detected` (and its `confirmedAt` is cleared), so it cannot be
 * credited until it re-confirms. A `detected` payment that reaches its required
 * count flips to `confirmed`.
 *
 * Only `detected`/`confirmed` rows are ever touched: a credited or dismissed
 * deposit is frozen, so this can never resurrect, double-settle or un-credit a
 * decision. Once a deposit is credited, a reversal is only ever a *compensating*
 * ledger entry made by an administrator — this function never edits the ledger.
 * Returns how many rows newly flipped to `confirmed`.
 */
export async function applyCryptoDepositConfirmations(
  chainInput: CryptoDepositChain | string,
  updates: CryptoDepositConfirmationUpdate[],
): Promise<number> {
  const chain = normalizeCryptoDepositChain(chainInput);
  if (!Array.isArray(updates) || updates.length === 0) return 0;
  const pool = await requirePool();
  let confirmed = 0;
  for (const update of updates) {
    const [rows] = await pool.query<any[]>(
      "SELECT id, userId, status, confirmations, requiredConfirmations FROM crypto_deposits WHERE chain = ? AND txHash = ? AND logIndex = ? LIMIT 1",
      [chain, update.txHash, update.logIndex],
    );
    const row = (rows as any[])[0];
    if (!row) continue;
    if (row.status !== "detected" && row.status !== "confirmed") continue;
    const transition = computeConfirmationTransition(
      {
        status: String(row.status),
        confirmations: Number(row.confirmations ?? 0),
        requiredConfirmations: Number(row.requiredConfirmations ?? 0),
      },
      update.confirmations,
    );
    // Set confirmedAt only on a fresh confirmation; clear it when a confirmed row
    // reverts to detected after losing confirmations.
    const setConfirmedAt = transition.status === "confirmed" && row.status !== "confirmed";
    const clearConfirmedAt = transition.reverted;
    await pool.query(
      `UPDATE crypto_deposits
          SET confirmations = ?,
              blockNumber = COALESCE(?, blockNumber),
              confirmedAt = CASE WHEN ? = 1 THEN CURRENT_TIMESTAMP WHEN ? = 1 THEN NULL ELSE confirmedAt END,
              status = ?
        WHERE id = ? AND status IN ('detected', 'confirmed')`,
      [
        transition.confirmations,
        update.blockNumber == null ? null : Number(update.blockNumber),
        setConfirmedAt ? 1 : 0,
        clearConfirmedAt ? 1 : 0,
        transition.status,
        Number(row.id),
      ],
    );
    if (setConfirmedAt) {
      confirmed += 1;
      await recordCryptoDepositEvent(Number(row.id), Number(row.userId), "system", null, "confirmed", `${chain} payment reached ${transition.confirmations} confirmations.`);
    } else if (transition.reverted) {
      await recordCryptoDepositEvent(Number(row.id), Number(row.userId), "system", null, "unconfirmed", `${chain} payment lost confirmations (reorg); awaiting re-confirmation.`);
    }
  }
  return confirmed;
}

/**
 * Count pending deposits (detected/confirmed) that have waited longer than
 * `olderThanHours`, for the watcher health surface. Best-effort: callers treat a
 * failure as zero.
 */
export async function countStalledCryptoDeposits(olderThanHours: number): Promise<number> {
  const hours = Math.floor(Number(olderThanHours));
  if (!Number.isFinite(hours) || hours <= 0) return 0;
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>(
    "SELECT COUNT(*) AS count FROM crypto_deposits WHERE status IN ('detected', 'confirmed') AND createdAt < (NOW() - INTERVAL ? HOUR)",
    [hours],
  );
  return Number((rows as any[])[0]?.count ?? 0);
}

/** Paginated deposit history for one customer, newest first. */
export async function listCustomerCryptoDeposits(userId: number, input: { cursor?: string; pageSize?: number; chain?: string } = {}) {
  requireCustomerId(userId);
  const pool = await requirePool();
  const pageSize = Math.max(1, Math.min(100, Math.floor(Number(input.pageSize) || 25)));
  const cursorId = Number(input.cursor);
  const hasCursor = Number.isSafeInteger(cursorId) && cursorId > 0;
  // A deposit page shows only its own chain's history, so BTC/ETH/USDT deposits
  // are never mixed together on one page.
  const chain = (CRYPTO_DEPOSIT_CHAINS as readonly string[]).includes(String(input.chain ?? "").toUpperCase())
    ? String(input.chain).toUpperCase()
    : null;
  const clauses = ["userId = ?"];
  const params: any[] = [userId];
  if (chain) {
    clauses.push("chain = ?");
    params.push(chain);
  }
  if (hasCursor) {
    clauses.push("id < ?");
    params.push(cursorId);
  }
  const [rows] = await pool.query<any[]>(
    `SELECT * FROM crypto_deposits WHERE ${clauses.join(" AND ")} ORDER BY id DESC LIMIT ${pageSize + 1}`,
    params,
  );
  const list = (rows as any[]).map(mapCryptoDepositRow);
  const hasMore = list.length > pageSize;
  const items = hasMore ? list.slice(0, pageSize) : list;
  return { items, hasMore, nextCursor: hasMore ? String(items[items.length - 1]?.id ?? "") : null };
}

// ---------------------------------------------------------------------------
// Admin queue, manual credit, dismiss, timeline and analytics
// ---------------------------------------------------------------------------

export type ListAdminCryptoDepositsInput = {
  cursor?: string;
  pageSize?: number;
  status?: string;
  chain?: string;
  userId?: number;
};

/** The review queue. Filters by status, chain and customer; newest first. */
export async function listAdminCryptoDeposits(input: ListAdminCryptoDepositsInput = {}) {
  const pool = await requirePool();
  const pageSize = Math.max(1, Math.min(100, Math.floor(Number(input.pageSize) || 25)));
  const cursorId = Number(input.cursor);
  const hasCursor = Number.isSafeInteger(cursorId) && cursorId > 0;
  const clauses: string[] = [];
  const params: any[] = [];
  if (hasCursor) {
    clauses.push("d.id < ?");
    params.push(cursorId);
  }
  if (input.status && ["detected", "confirmed", "credited", "dismissed"].includes(input.status)) {
    clauses.push("d.status = ?");
    params.push(input.status);
  }
  if (input.chain && (CRYPTO_DEPOSIT_CHAINS as readonly string[]).includes(String(input.chain).toUpperCase())) {
    clauses.push("d.chain = ?");
    params.push(String(input.chain).toUpperCase());
  }
  if (Number.isSafeInteger(Number(input.userId)) && Number(input.userId) > 0) {
    clauses.push("d.userId = ?");
    params.push(Number(input.userId));
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const [rows] = await pool.query<any[]>(
    `SELECT d.*, u.name AS customerName, u.email AS customerEmail
       FROM crypto_deposits d
       LEFT JOIN users u ON u.id = d.userId
       ${where}
      ORDER BY d.id DESC LIMIT ${pageSize + 1}`,
    params,
  );
  const mapped = (rows as any[]).map((row) => ({
    ...mapCryptoDepositRow(row),
    customerName: row.customerName == null ? null : String(row.customerName),
    customerEmail: row.customerEmail == null ? null : String(row.customerEmail),
  }));
  const hasMore = mapped.length > pageSize;
  const items = hasMore ? mapped.slice(0, pageSize) : mapped;
  const settings = await getCryptoDepositSettings();
  return {
    items,
    hasMore,
    nextCursor: hasMore ? String(items[items.length - 1]?.id ?? "") : null,
    chains: settings.chains.map((entry) => ({ chain: entry.chain, label: entry.label, enabled: entry.enabled })),
  };
}

/** The append-only audit trail for one deposit, oldest first. */
export async function listCryptoDepositEvents(depositId: number, userId?: number) {
  if (!Number.isSafeInteger(depositId) || depositId <= 0) throw new Error("A valid deposit is required.");
  const pool = await requirePool();
  if (userId !== undefined) {
    const [owner] = await pool.query<any[]>("SELECT id FROM crypto_deposits WHERE id = ? AND userId = ? LIMIT 1", [depositId, userId]);
    if (!(owner as any[])[0]) throw new Error("Deposit was not found.");
  }
  const [rows] = await pool.query<any[]>(
    "SELECT id, actorType, actorId, event, detail, createdAt FROM crypto_deposit_audit_events WHERE depositId = ? ORDER BY id ASC LIMIT 200",
    [depositId],
  );
  return (rows as any[]).map((row) => ({
    id: Number(row.id),
    actorType: String(row.actorType ?? "system"),
    actorId: row.actorId == null ? null : Number(row.actorId),
    event: String(row.event ?? ""),
    detail: row.detail == null ? null : String(row.detail),
    createdAt: asTimestamp(row.createdAt),
  }));
}

/** Admin-recorded payment (used until the automatic watcher is running). */
export async function recordCryptoDepositAsAdmin(adminId: number, input: RecordCryptoDepositInput) {
  requireAdminId(adminId);
  const { deposit, created } = await recordCryptoDeposit(input);
  if (created) {
    await recordCryptoDepositEvent(deposit.id, deposit.userId, "admin", adminId, "detected", "Recorded manually by an administrator.");
    await notifyAdminsOfCryptoDeposit(deposit);
  }
  return { deposit, created };
}

/**
 * Tell every administrator that money has arrived, without crediting anything.
 * The customer is notified only when an administrator credits the deposit.
 *
 * This is the single alert point for both detection paths — the automatic
 * on-chain watcher and an administrator recording a deposit by hand — so both
 * create the in-app notification AND email every administrator on the shared
 * SMTP transport (recipients are the administrator accounts managed in the
 * Administrators menu). Email is best-effort: a missing transport or a failed
 * send never blocks detection and never credits anything.
 */
export async function notifyAdminsOfCryptoDeposit(deposit: CryptoDepositRow): Promise<void> {
  try {
    const pool = await requirePool();
    const meta = CRYPTO_DEPOSIT_CHAIN_META[deposit.chain];
    const [admins] = await pool.query<any[]>("SELECT id, email FROM users WHERE role = 'admin' LIMIT 200");
    for (const admin of admins as any[]) {
      await createNotification(
        Number(admin.id),
        `${meta.label} deposit detected`,
        `A ${meta.label} payment of ${deposit.amountMinor} ${deposit.chain} minor units arrived at a customer deposit address. Review and credit it manually in Crypto Deposits.`,
        { eventKey: `crypto-deposit:${deposit.id}:detected`, category: "deposit", priority: "high" },
      );
    }
    const recipients = (admins as any[])
      .map((admin) => String(admin.email ?? "").trim())
      .filter((email) => email.length > 0);
    if (recipients.length && (await isEmailAdminConfigured())) {
      const amount = formatChainAmount(deposit.chain, deposit.amountMinor);
      const subject = `[WiseBond] ${meta.label} deposit detected — manual review required`;
      const html = [
        `<p>A <strong>${meta.label}</strong> deposit has arrived at a customer deposit address and needs manual review.</p>`,
        `<table cellpadding="6" cellspacing="0" border="0">`,
        `<tr><td><strong>Amount</strong></td><td>${amount} ${deposit.chain}</td></tr>`,
        `<tr><td><strong>Network</strong></td><td>${meta.networkLabel}</td></tr>`,
        `<tr><td><strong>Deposit reference</strong></td><td>crypto-${deposit.id}</td></tr>`,
        `<tr><td><strong>Customer account</strong></td><td>#${deposit.userId}</td></tr>`,
        `<tr><td><strong>Transaction</strong></td><td>${deposit.txHash}</td></tr>`,
        `<tr><td><strong>Deposit address</strong></td><td>${deposit.address}</td></tr>`,
        `</table>`,
        `<p>Nothing is credited automatically. Sign in to <strong>Finance &rarr; Crypto Deposits</strong> to confirm the payment and credit the customer wallet manually.</p>`,
      ].join("");
      try {
        await sendEmail({ to: recipients, subject, html });
      } catch (emailError) {
        console.error("[CryptoDeposits] Admin deposit email failed:", emailError instanceof Error ? emailError.name : "UnknownError");
      }
    }
  } catch (error) {
    console.error("[CryptoDeposits] Admin detection notification failed:", error instanceof Error ? error.name : "UnknownError");
  }
}

/**
 * Convert an amount expressed in a chain's `chainDecimals` smallest unit to the
 * platform wallet's smallest unit (`walletScale`). For the current chains the two
 * scales already agree (see `CRYPTO_DEPOSIT_CHAIN_META`), so this is normally an
 * identity; it exists so a future chain whose on-chain precision differs from the
 * wallet registry still converts explicitly and fails closed when it would lose
 * all value.
 */
export function convertChainMinorToWalletMinor(chainMinor: number, chainDecimals: number, walletScale: number): number {
  if (!Number.isSafeInteger(chainMinor) || chainMinor <= 0) throw new Error("The deposit amount is invalid.");
  if (!Number.isSafeInteger(chainDecimals) || chainDecimals < 0 || chainDecimals > 18) throw new Error("The chain precision is invalid.");
  if (!Number.isSafeInteger(walletScale) || walletScale < 0 || walletScale > 18) throw new Error("The wallet precision is invalid.");
  if (walletScale === chainDecimals) return chainMinor;
  if (walletScale > chainDecimals) {
    const scaled = chainMinor * 10 ** (walletScale - chainDecimals);
    if (!Number.isSafeInteger(scaled)) throw new Error("The deposit amount is too large to credit.");
    return scaled;
  }
  return Math.floor(chainMinor / 10 ** (chainDecimals - walletScale));
}

async function resolveWalletScale(walletCode: string): Promise<number> {
  const currencies = await listCurrencies();
  const entry = (currencies as any[]).find((currency) => String(currency.code).toUpperCase() === walletCode.toUpperCase());
  if (!entry) throw new Error(`Wallet ${walletCode} is not enabled. Add it in the Currency registry before crediting this deposit.`);
  const scale = Number(entry.scale);
  if (!Number.isSafeInteger(scale) || scale < 0 || scale > 18) throw new Error(`Wallet ${walletCode} has an invalid precision.`);
  return scale;
}

export type CreditCryptoDepositInput = { depositId: number; amountMinor?: number; note: string };

/**
 * Administrator manual credit. Nothing credits automatically: the administrator
 * decides. The credit is committed through the authoritative
 * `adjustCustomerBalance` ledger path with a per-deposit idempotency key, so a
 * retry (or a double click) can never credit the same deposit twice. The
 * customer notification is sent only after the ledger entry has committed.
 */
export async function creditCryptoDeposit(adminId: number, input: CreditCryptoDepositInput) {
  requireAdminId(adminId);
  if (!Number.isSafeInteger(input.depositId) || input.depositId <= 0) throw new Error("A valid deposit is required.");
  const note = String(input.note ?? "").trim();
  if (note.length < 3 || note.length > 1000) throw new Error("A clear administrator note is required.");
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>("SELECT * FROM crypto_deposits WHERE id = ? LIMIT 1", [input.depositId]);
  const raw = (rows as any[])[0];
  if (!raw) throw new Error("Deposit was not found.");
  const deposit = mapCryptoDepositRow(raw);
  if (deposit.status === "credited") {
    return { deposit, ledgerId: deposit.creditedLedgerId, idempotentReplay: true as const };
  }
  if (deposit.status === "dismissed") throw new Error("A dismissed deposit cannot be credited.");
  const meta = CRYPTO_DEPOSIT_CHAIN_META[deposit.chain];
  const confirmedMinor = Number.isSafeInteger(Number(input.amountMinor)) && Number(input.amountMinor) > 0
    ? Number(input.amountMinor)
    : deposit.amountMinor;
  const walletScale = await resolveWalletScale(meta.walletCode);
  const walletMinor = convertChainMinorToWalletMinor(confirmedMinor, meta.decimals, walletScale);
  if (!Number.isSafeInteger(walletMinor) || walletMinor <= 0) {
    throw new Error("This amount is below the smallest unit the wallet can hold and cannot be credited.");
  }
  const ledgerResult = await adjustCustomerBalance(adminId, {
    userId: deposit.userId,
    currency: meta.walletCode,
    amountMinor: walletMinor,
    mode: "credit",
    creditClassification: "qualifying_deposit",
    reason: `Crypto deposit ${deposit.chain} ${deposit.txHash} credited. ${note}`,
    idempotencyKey: `crypto-deposit:${deposit.id}`,
  });
  const creditedUsdMinor = (ledgerResult as any)?.qualifyingDepositUsdMinor;
  const ledgerId = Number((ledgerResult as any)?.ledgerId ?? 0) || null;
  await pool.query(
    `UPDATE crypto_deposits
        SET status = 'credited', amountMinor = ?, note = ?, creditedAt = CURRENT_TIMESTAMP, creditedBy = ?, creditedLedgerId = ?, creditedUsdMinor = ?
      WHERE id = ?`,
    [confirmedMinor, note, adminId, ledgerId, Number.isSafeInteger(creditedUsdMinor) ? creditedUsdMinor : null, deposit.id],
  );
  await recordCryptoDepositEvent(deposit.id, deposit.userId, "admin", adminId, "credited", note);
  try {
    await createNotification(
      deposit.userId,
      "Crypto deposit credited",
      `Your ${meta.label} deposit was confirmed and credited to your ${meta.walletCode} wallet.`,
      { eventKey: `crypto-deposit:${deposit.id}:credited`, category: "deposit", priority: "high", emailEventKey: "deposit_credited", emailValues: { amount: String(deposit.amountMinor), currency: meta.walletCode, reference: `crypto-${deposit.id}` } },
    );
  } catch (error) {
    console.error("[CryptoDeposits] Credit notification failed after ledger commit:", error instanceof Error ? error.name : "UnknownError");
  }
  const [updated] = await pool.query<any[]>("SELECT * FROM crypto_deposits WHERE id = ? LIMIT 1", [deposit.id]);
  return { deposit: mapCryptoDepositRow(updated[0]), ledgerId, idempotentReplay: Boolean((ledgerResult as any)?.idempotentReplay) };
}

export type DismissCryptoDepositInput = { depositId: number; note: string };

/** Administrator dismissal. Records the decision; nothing is credited. */
export async function dismissCryptoDeposit(adminId: number, input: DismissCryptoDepositInput) {
  requireAdminId(adminId);
  if (!Number.isSafeInteger(input.depositId) || input.depositId <= 0) throw new Error("A valid deposit is required.");
  const note = String(input.note ?? "").trim();
  if (note.length < 3 || note.length > 1000) throw new Error("A clear administrator note is required.");
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>("SELECT * FROM crypto_deposits WHERE id = ? LIMIT 1", [input.depositId]);
  const raw = (rows as any[])[0];
  if (!raw) throw new Error("Deposit was not found.");
  const deposit = mapCryptoDepositRow(raw);
  if (deposit.status === "credited") throw new Error("A credited deposit cannot be changed.");
  if (deposit.status === "dismissed") return { deposit };
  await pool.query(
    "UPDATE crypto_deposits SET status = 'dismissed', note = ?, dismissedAt = CURRENT_TIMESTAMP, dismissedBy = ? WHERE id = ?",
    [note, adminId, deposit.id],
  );
  await recordCryptoDepositEvent(deposit.id, deposit.userId, "admin", adminId, "dismissed", note);
  const [updated] = await pool.query<any[]>("SELECT * FROM crypto_deposits WHERE id = ? LIMIT 1", [deposit.id]);
  return { deposit: mapCryptoDepositRow(updated[0]) };
}

/** Counts and (where known) USD totals for the deposit desk header. */
export async function getCryptoDepositAnalytics() {
  const pool = await requirePool();
  const [rows] = await pool.query<any[]>(
    `SELECT chain, status, COUNT(*) AS count, COALESCE(SUM(amountMinor), 0) AS totalMinor
       FROM crypto_deposits GROUP BY chain, status`,
  );
  const settings = await getCryptoDepositSettings();
  const byChain: Record<string, { chain: CryptoDepositChain; label: string; enabled: boolean; detected: number; confirmed: number; credited: number; dismissed: number; count: number }> = {};
  for (const entry of settings.chains) {
    byChain[entry.chain] = { chain: entry.chain, label: entry.label, enabled: entry.enabled, detected: 0, confirmed: 0, credited: 0, dismissed: 0, count: 0 };
  }
  let pendingCount = 0;
  let creditedCount = 0;
  for (const row of rows as any[]) {
    const chain = normalizeCryptoDepositChain(row.chain);
    const bucket = byChain[chain] ?? (byChain[chain] = { chain, label: CRYPTO_DEPOSIT_CHAIN_META[chain].label, enabled: false, detected: 0, confirmed: 0, credited: 0, dismissed: 0, count: 0 });
    const count = Number(row.count ?? 0);
    bucket.count += count;
    if (row.status === "detected") { bucket.detected += count; pendingCount += count; }
    else if (row.status === "confirmed") { bucket.confirmed += count; pendingCount += count; }
    else if (row.status === "credited") { bucket.credited += count; creditedCount += count; }
    else if (row.status === "dismissed") { bucket.dismissed += count; }
  }
  const [creditedRows] = await pool.query<any[]>(
    "SELECT COALESCE(SUM(creditedUsdMinor), 0) AS usdMinor FROM crypto_deposits WHERE status = 'credited'",
  );
  return {
    chains: settings.chains.map((entry) => byChain[entry.chain]),
    pendingCount,
    creditedCount,
    creditedUsdMinor: Number((creditedRows as any[])[0]?.usdMinor ?? 0),
  };
}

/** Exported for the watcher (Stage 5) and contract tests. */
export const __internal = {
  CREATE_ADDRESSES_TABLE_SQL,
  CREATE_DERIVATION_COUNTERS_TABLE_SQL,
  CREATE_DEPOSITS_TABLE_SQL,
  CREATE_AUDIT_TABLE_SQL,
  mapCryptoDepositRow,
  mapAddressRow,
};
