// Crypto deposit watcher (BTC / ETH / USDT) — Stage 5.
//
// A background worker that notices on-chain payments to customers' deposit
// addresses and tells the administrators. It NEVER credits and NEVER moves
// funds: detection only records a `crypto_deposits` row (idempotent on
// `UNIQUE(chain, txHash, logIndex)`) and raises an admin notification. An
// administrator still credits each deposit manually in Stage 4's review queue.
//
// Providers (free tiers):
//   BTC      : mempool.space / Blockstream REST  (no key)
//   ETH/USDT : Alchemy JSON-RPC (`alchemy_getAssetTransfers`)
//
// The module is written so the decision logic is pure and unit-testable:
//   * parsers turn a provider payload into normalised payments,
//   * `selectDueWatchAddresses` implements the tiered polling schedule,
//   * `runCryptoDepositWatchCycle` glues them to the database through injectable
//     dependencies.
//
// Fail closed: a provider error is reported and the cycle keeps going; nothing is
// ever fabricated from a failed read. The same payment can never be recorded (or
// credited) twice because the database enforces the uniqueness.

import {
  CRYPTO_DEPOSIT_CHAIN_META,
  CRYPTO_DEPOSIT_CHAINS,
  normalizeCryptoDepositChain,
  type CryptoDepositChain,
} from "@shared/crypto-deposits";
import {
  applyCryptoDepositConfirmations,
  countStalledCryptoDeposits,
  ensureCryptoDepositSchema,
  getCryptoDepositSettings,
  notifyAdminsOfCryptoDeposit,
  recordCryptoDeposit,
  type CryptoDepositConfirmationUpdate,
  type CryptoDepositRow,
  type CryptoDepositSettings,
  type CryptoDepositWatchPolicy,
  type RecordCryptoDepositInput,
} from "./cryptoDeposits";
import {
  assessCryptoDepositWatcherHealth,
  DEFAULT_WATCHER_HEALTH_THRESHOLDS,
  isWithinCryptoDepositCap,
  redactProviderError,
} from "./cryptoDepositsSecurity";
import { getRawDbPool } from "./db";

// ---------------------------------------------------------------------------
// Configuration (environment)
// ---------------------------------------------------------------------------

/** Base URL of the BTC REST provider (mempool.space, or its testnet4/signet host). */
export const CRYPTO_DEPOSIT_BTC_API_ENV = "CRYPTO_DEPOSIT_BTC_API";
/** Full Alchemy JSON-RPC endpoint, including the API key, for ETH and USDT reads. */
export const CRYPTO_DEPOSIT_ALCHEMY_URL_ENV = "CRYPTO_DEPOSIT_ALCHEMY_URL";
/** Set to `1`/`true` to stop the watcher entirely (e.g. during an incident). */
export const CRYPTO_DEPOSIT_WATCH_DISABLED_ENV = "CRYPTO_DEPOSIT_WATCH_DISABLED";
/** Maximum addresses polled in one cycle, to stay within free provider limits. */
export const CRYPTO_DEPOSIT_WATCH_MAX_PER_CYCLE_ENV = "CRYPTO_DEPOSIT_WATCH_MAX_PER_CYCLE";

export const DEFAULT_BTC_API_BASE = "https://mempool.space";
export const DEFAULT_MAX_ADDRESSES_PER_CYCLE = 200;
/** Per-address transfer page requested from Alchemy (0x19 = 25). */
const ALCHEMY_MAX_TRANSFERS = "0x19";

/** On-chain smallest-unit decimals. ETH is wei (18) but stored at scale 8. */
const ONCHAIN_DECIMALS: Record<CryptoDepositChain, number> = { BTC: 8, ETH: 18, USDT: 6 };

function readEnv(name: string): string {
  return String(process.env[name] ?? "").trim();
}

export function isWatcherDisabled(): boolean {
  const value = readEnv(CRYPTO_DEPOSIT_WATCH_DISABLED_ENV).toLowerCase();
  return value === "1" || value === "true" || value === "yes";
}

export function resolveBtcApiBase(): string | null {
  if (isWatcherDisabled()) return null;
  const configured = readEnv(CRYPTO_DEPOSIT_BTC_API_ENV);
  return (configured || DEFAULT_BTC_API_BASE).replace(/\/+$/, "");
}

export function resolveAlchemyUrl(): string | null {
  if (isWatcherDisabled()) return null;
  return readEnv(CRYPTO_DEPOSIT_ALCHEMY_URL_ENV) || null;
}

export function resolveMaxAddressesPerCycle(): number {
  const value = Number(readEnv(CRYPTO_DEPOSIT_WATCH_MAX_PER_CYCLE_ENV));
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, 5_000) : DEFAULT_MAX_ADDRESSES_PER_CYCLE;
}

// ---------------------------------------------------------------------------
// Normalised payment
// ---------------------------------------------------------------------------

export type NormalizedCryptoPayment = {
  chain: CryptoDepositChain;
  txHash: string;
  logIndex: number;
  /** Amount in the platform's stored minor unit for the chain. */
  amountMinor: number;
  confirmations: number;
  blockNumber: number | null;
  fromAddress: string | null;
  tokenContract: string | null;
};

function hexToBigInt(value: unknown): bigint | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!/^0x[0-9a-fA-F]+$/.test(text)) return null;
  try {
    return BigInt(text);
  } catch {
    return null;
  }
}

/**
 * Convert a raw on-chain amount (smallest on-chain unit) into the platform's
 * stored minor unit for a chain, using integer maths. Fails closed when the value
 * is non-positive or would exceed a safe JavaScript integer.
 */
export function normalizeOnChainAmount(rawMinor: bigint, chain: CryptoDepositChain): number {
  if (rawMinor <= 0n) throw new Error("The detected amount must be positive.");
  const source = ONCHAIN_DECIMALS[chain];
  const target = CRYPTO_DEPOSIT_CHAIN_META[chain].decimals;
  const scaled = target >= source ? rawMinor * 10n ** BigInt(target - source) : rawMinor / 10n ** BigInt(source - target);
  if (scaled <= 0n) throw new Error("The detected amount is below the smallest unit the wallet can hold.");
  if (scaled > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("The detected amount is too large to record safely.");
  return Number(scaled);
}

// ---------------------------------------------------------------------------
// BTC parser (mempool.space / Blockstream)
// ---------------------------------------------------------------------------

export function parseBtcTipHeight(payload: unknown): number {
  const height = Number(String(payload ?? "").trim());
  if (!Number.isInteger(height) || height < 0) throw new Error("The BTC provider returned an invalid block height.");
  return height;
}

/**
 * Parse `GET /api/address/:address/txs` into payments to `address`. Only outputs
 * paying this address count; the net received per transaction is summed.
 */
export function parseBtcAddressTransactions(
  payload: unknown,
  options: { address: string; tipHeight: number },
): NormalizedCryptoPayment[] {
  if (!Array.isArray(payload)) throw new Error("The BTC provider returned an unexpected payload.");
  const payments: NormalizedCryptoPayment[] = [];
  for (const tx of payload as any[]) {
    const txHash = String(tx?.txid ?? "");
    if (!/^[0-9a-fA-F]{64}$/.test(txHash)) continue;
    let sats = 0n;
    let paysUs = false;
    for (const vout of Array.isArray(tx?.vout) ? tx.vout : []) {
      if (String(vout?.scriptpubkey_address ?? "") !== options.address) continue;
      const value = Number(vout?.value ?? 0);
      if (Number.isFinite(value) && value > 0) {
        paysUs = true;
        sats += BigInt(Math.floor(value));
      }
    }
    if (!paysUs || sats <= 0n) continue;
    const confirmed = tx?.status?.confirmed === true && Number.isInteger(tx?.status?.block_height);
    const blockNumber = confirmed ? Number(tx.status.block_height) : null;
    const confirmations = confirmed && blockNumber !== null ? Math.max(1, options.tipHeight - blockNumber + 1) : 0;
    let fromAddress: string | null = null;
    for (const vin of Array.isArray(tx?.vin) ? tx.vin : []) {
      const candidate = vin?.prevout?.scriptpubkey_address;
      if (typeof candidate === "string" && candidate) {
        fromAddress = candidate;
        break;
      }
    }
    payments.push({
      chain: "BTC",
      txHash,
      logIndex: 0,
      amountMinor: normalizeOnChainAmount(sats, "BTC"),
      confirmations,
      blockNumber,
      fromAddress,
      tokenContract: null,
    });
  }
  return payments;
}

// ---------------------------------------------------------------------------
// Alchemy parser (ETH native + USDT ERC-20)
// ---------------------------------------------------------------------------

export function parseAlchemyBlockNumber(payload: unknown): number {
  const block = hexToBigInt((payload as any)?.result);
  if (block === null || block < 0n || block > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new Error("Alchemy returned an invalid block number.");
  }
  return Number(block);
}

export type AlchemyTransferOptions = {
  chain: Extract<CryptoDepositChain, "ETH" | "USDT">;
  address: string;
  usdtContract: string | null;
  tipBlock: number;
};

/**
 * Parse an `alchemy_getAssetTransfers` result into payments to `address`. For the
 * token chain, only transfers of the configured USDT contract are accepted — every
 * other ERC-20 sent to a deposit address is ignored.
 */
export function parseAlchemyTransfers(
  payload: unknown,
  options: AlchemyTransferOptions,
): NormalizedCryptoPayment[] {
  const transfers = (payload as any)?.result?.transfers;
  if (!Array.isArray(transfers)) throw new Error("Alchemy returned an unexpected payload.");
  const target = options.address.toLowerCase();
  const expectedContract = options.chain === "USDT" ? (options.usdtContract ?? "").toLowerCase() : "";
  const payments: NormalizedCryptoPayment[] = [];
  for (const transfer of transfers as any[]) {
    const txHash = String(transfer?.hash ?? "");
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) continue;
    if (String(transfer?.to ?? "").toLowerCase() !== target) continue;
    const raw = hexToBigInt(transfer?.rawContract?.value);
    if (raw === null || raw <= 0n) continue;
    const block = hexToBigInt(transfer?.blockNum);
    if (block === null || block > BigInt(Number.MAX_SAFE_INTEGER)) continue;
    let amountMinor: number;
    try {
      amountMinor = normalizeOnChainAmount(raw, options.chain);
    } catch {
      continue;
    }
    if (options.chain === "USDT") {
      const contract = String(transfer?.rawContract?.address ?? "").toLowerCase();
      if (!expectedContract || contract !== expectedContract) continue;
    }
    const blockNumber = Number(block);
    let logIndex = 0;
    const rawLogIndex = hexToBigInt(transfer?.log?.logIndex);
    if (rawLogIndex !== null && rawLogIndex <= BigInt(Number.MAX_SAFE_INTEGER)) logIndex = Number(rawLogIndex);
    payments.push({
      chain: options.chain,
      txHash,
      logIndex,
      amountMinor,
      confirmations: Math.max(0, options.tipBlock - blockNumber + 1),
      blockNumber,
      fromAddress: transfer?.from ? String(transfer.from) : null,
      tokenContract: options.chain === "USDT" ? options.usdtContract : null,
    });
  }
  return payments;
}

// ---------------------------------------------------------------------------
// Provider HTTP
// ---------------------------------------------------------------------------

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown>; text?: () => Promise<string> }>;

function defaultFetch(): FetchLike {
  const impl = (globalThis as { fetch?: unknown }).fetch;
  if (typeof impl !== "function") throw new Error("No fetch implementation is available for the crypto deposit watcher.");
  return impl.bind(globalThis) as FetchLike;
}

export async function fetchBtcTipHeight(base: string, fetchImpl: FetchLike): Promise<number> {
  const response = await fetchImpl(`${base}/api/blocks/tip/height`);
  if (!response.ok) throw new Error(`BTC provider tip request failed (HTTP ${response.status}).`);
  const text = response.text ? await response.text() : JSON.stringify(await response.json());
  return parseBtcTipHeight(text);
}

export async function fetchBtcAddressTransactions(base: string, address: string, fetchImpl: FetchLike): Promise<unknown> {
  const response = await fetchImpl(`${base}/api/address/${encodeURIComponent(address)}/txs`);
  if (!response.ok) throw new Error(`BTC provider address request failed (HTTP ${response.status}).`);
  return response.json();
}

async function alchemyRpc(url: string, method: string, params: unknown[], fetchImpl: FetchLike): Promise<unknown> {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!response.ok) throw new Error(`Alchemy request failed (HTTP ${response.status}).`);
  const payload = (await response.json()) as any;
  if (payload && typeof payload === "object" && payload.error) {
    throw new Error(`Alchemy reported an error: ${String(payload.error?.message ?? "unknown")}`);
  }
  return payload;
}

export async function fetchAlchemyTipBlock(url: string, fetchImpl: FetchLike): Promise<number> {
  return parseAlchemyBlockNumber(await alchemyRpc(url, "eth_blockNumber", [], fetchImpl));
}

export async function fetchAlchemyTransfers(
  url: string,
  input: { address: string; chain: Extract<CryptoDepositChain, "ETH" | "USDT">; usdtContract: string | null },
  fetchImpl: FetchLike,
): Promise<unknown> {
  const params: Record<string, unknown> = {
    fromBlock: "0x0",
    toAddress: input.address,
    category: [input.chain === "ETH" ? "external" : "erc20"],
    withMetadata: false,
    excludeZeroValue: true,
    maxCount: ALCHEMY_MAX_TRANSFERS,
  };
  if (input.chain === "USDT" && input.usdtContract) params.contractAddresses = [input.usdtContract];
  return alchemyRpc(url, "alchemy_getAssetTransfers", [params], fetchImpl);
}

// ---------------------------------------------------------------------------
// Tiered scheduling (pure)
// ---------------------------------------------------------------------------

export type WatchAddress = {
  userId: number;
  chain: CryptoDepositChain;
  address: string;
  derivationIndex: number;
  createdAtMs: number;
  lastActivityMs: number | null;
};

export function watchAddressKey(chain: CryptoDepositChain, address: string): string {
  return `${chain}|${address}`;
}

/** An address is "active" (polled often) near creation or its latest payment. */
export function isActiveWatchAddress(address: WatchAddress, quietAfterHours: number, nowMs: number): boolean {
  const horizon = nowMs - quietAfterHours * 3_600_000;
  if ((address.createdAtMs || 0) >= horizon) return true;
  return address.lastActivityMs != null && address.lastActivityMs >= horizon;
}

export type WatchSchedule = { selected: WatchAddress[]; dueCount: number; deferredCount: number };

/**
 * Choose which addresses to poll this cycle. Active addresses are due far more
 * often than quiet ones, and the most recently active are polled first so a
 * bounded cycle still prioritises the addresses most likely to hold new money.
 */
export function selectDueWatchAddresses(
  addresses: WatchAddress[],
  input: { nowMs: number; policy: CryptoDepositWatchPolicy; lastPolledAtMs: Map<string, number>; maxPerCycle: number },
): WatchSchedule {
  const due: WatchAddress[] = [];
  for (const address of addresses) {
    const active = isActiveWatchAddress(address, input.policy.quietAfterHours, input.nowMs);
    const intervalMs = Math.max(1, (active ? input.policy.activeIntervalSeconds : input.policy.quietIntervalSeconds) * 1000);
    const lastPolled = input.lastPolledAtMs.get(watchAddressKey(address.chain, address.address));
    if (lastPolled === undefined || input.nowMs - lastPolled >= intervalMs) due.push(address);
  }
  due.sort((a, b) => (b.lastActivityMs ?? b.createdAtMs) - (a.lastActivityMs ?? a.createdAtMs));
  const limit = Math.max(0, input.maxPerCycle);
  return { selected: due.slice(0, limit), dueCount: due.length, deferredCount: Math.max(0, due.length - limit) };
}

// ---------------------------------------------------------------------------
// Database loading
// ---------------------------------------------------------------------------

async function loadWatchAddressesFromDb(settings: CryptoDepositSettings): Promise<WatchAddress[]> {
  const enabled = settings.chains.filter((entry) => entry.enabled).map((entry) => entry.chain);
  if (enabled.length === 0) return [];
  await ensureCryptoDepositSchema();
  const pool = await getRawDbPool();
  if (!pool) throw new Error("Database is not available for the crypto deposit watcher.");
  const placeholders = enabled.map(() => "?").join(", ");
  const [rows] = await pool.query<any[]>(
    `SELECT a.userId, a.chain, a.address, a.derivationIndex, a.createdAt,
            (SELECT MAX(d.createdAt) FROM crypto_deposits d
              WHERE d.chain = a.chain AND d.address = a.address) AS lastActivityAt
       FROM crypto_deposit_addresses a
      WHERE a.chain IN (${placeholders})
      ORDER BY a.id ASC
      LIMIT 100000`,
    enabled,
  );
  return (rows as any[]).map((row) => ({
    userId: Number(row.userId),
    chain: normalizeCryptoDepositChain(row.chain),
    address: String(row.address ?? ""),
    derivationIndex: Number(row.derivationIndex ?? 0),
    createdAtMs: Number.isFinite(Date.parse(String(row.createdAt))) ? Date.parse(String(row.createdAt)) : 0,
    lastActivityMs: row.lastActivityAt && Number.isFinite(Date.parse(String(row.lastActivityAt))) ? Date.parse(String(row.lastActivityAt)) : null,
  }));
}

// ---------------------------------------------------------------------------
// The cycle
// ---------------------------------------------------------------------------

export type CryptoDepositWatchSummary = {
  at: string;
  polled: number;
  detected: number;
  confirmed: number;
  deferred: number;
  addressCount: number;
  activeCount: number;
  providerErrors: string[];
  skipped: Array<{ chain: CryptoDepositChain; reason: string }>;
};

export type CryptoDepositWatchDeps = {
  now?: () => number;
  fetchImpl?: FetchLike;
  loadWatchAddresses?: (settings: CryptoDepositSettings) => Promise<WatchAddress[]>;
  loadSettings?: () => Promise<CryptoDepositSettings>;
  record?: (input: RecordCryptoDepositInput) => Promise<{ deposit: CryptoDepositRow; created: boolean }>;
  notify?: (deposit: CryptoDepositRow) => Promise<void>;
  applyConfirmations?: (chain: CryptoDepositChain, updates: CryptoDepositConfirmationUpdate[]) => Promise<number>;
  btcBase?: string | null;
  alchemyUrl?: string | null;
  maxPerCycle?: number;
  lastPolledAtMs?: Map<string, number>;
};

let lastWatchSummary: CryptoDepositWatchSummary | null = null;
const polledAtMs = new Map<string, number>();

/** The in-memory schedule shared across cycles (a restart just re-polls once). */
export function watcherLastPolledMap(): Map<string, number> {
  return polledAtMs;
}

/**
 * Run one watcher cycle. Injectable for tests; production callers use the
 * defaults. Never credits and never throws for a single provider failure.
 */
export async function runCryptoDepositWatchCycle(deps: CryptoDepositWatchDeps = {}): Promise<CryptoDepositWatchSummary> {
  const now = deps.now ?? (() => Date.now());
  const nowMs = now();
  const settings = await (deps.loadSettings ?? getCryptoDepositSettings)();
  const addresses = await (deps.loadWatchAddresses ?? loadWatchAddressesFromDb)(settings);
  const btcBase = deps.btcBase !== undefined ? deps.btcBase : resolveBtcApiBase() ;
  const alchemyUrl = deps.alchemyUrl !== undefined ? deps.alchemyUrl : resolveAlchemyUrl();
  const maxPerCycle = deps.maxPerCycle ?? resolveMaxAddressesPerCycle();
  const scheduleMap = deps.lastPolledAtMs ?? polledAtMs;

  const providerErrors: string[] = [];
  const skipped: Array<{ chain: CryptoDepositChain; reason: string }> = [];

  const enabledChains = new Set(settings.chains.filter((entry) => entry.enabled).map((entry) => entry.chain));
  const { selected, deferredCount } = selectDueWatchAddresses(addresses, {
    nowMs,
    policy: settings.watchPolicy,
    lastPolledAtMs: scheduleMap,
    maxPerCycle,
  });
  const addressCount = addresses.length;
  const activeCount = addresses.filter((entry) => isActiveWatchAddress(entry, settings.watchPolicy.quietAfterHours, nowMs)).length;

  if (isWatcherDisabled()) {
    const summary: CryptoDepositWatchSummary = {
      at: new Date(nowMs).toISOString(),
      polled: 0,
      detected: 0,
      confirmed: 0,
      deferred: deferredCount,
      addressCount,
      activeCount,
      providerErrors,
      skipped: [...CRYPTO_DEPOSIT_CHAINS].filter((chain) => enabledChains.has(chain)).map((chain) => ({ chain, reason: "The watcher is disabled." })),
    };
    lastWatchSummary = summary;
    return summary;
  }

  const record = deps.record ?? recordCryptoDeposit;
  const notify = deps.notify ?? notifyAdminsOfCryptoDeposit;
  const applyConfirmations = deps.applyConfirmations ?? applyCryptoDepositConfirmations;
  const fetchImpl = deps.fetchImpl ?? defaultFetch();

  // Fetch the chain tip once per involved chain family.
  const needsBtc = selected.some((entry) => entry.chain === "BTC");
  const needsEvm = selected.some((entry) => entry.chain !== "BTC");
  let btcTip: number | null = null;
  let evmTip: number | null = null;
  if (needsBtc) {
    if (!btcBase) skipped.push({ chain: "BTC", reason: "No BTC provider is configured." });
    else {
      try {
        btcTip = await fetchBtcTipHeight(btcBase, fetchImpl);
      } catch (error) {
        providerErrors.push(`BTC tip: ${error instanceof Error ? error.message : "unknown"}`);
      }
    }
  }
  if (needsEvm) {
    if (!alchemyUrl) {
      for (const chain of ["ETH", "USDT"] as const) if (selected.some((e) => e.chain === chain)) skipped.push({ chain, reason: "No Alchemy endpoint is configured." });
    } else {
      try {
        evmTip = await fetchAlchemyTipBlock(alchemyUrl, fetchImpl);
      } catch (error) {
        providerErrors.push(`EVM tip: ${error instanceof Error ? error.message : "unknown"}`);
      }
    }
  }

  let polled = 0;
  let detected = 0;
  // Each confirmation update is tagged with its chain so the update can be
  // grouped and applied with one query per chain.
  const confirmationUpdates: Array<{ chain: CryptoDepositChain; update: CryptoDepositConfirmationUpdate }> = [];

  for (const address of selected) {
    scheduleMap.set(watchAddressKey(address.chain, address.address), nowMs);
    let payments: NormalizedCryptoPayment[] = [];
    try {
      if (address.chain === "BTC") {
        if (!btcBase || btcTip === null) continue;
        payments = parseBtcAddressTransactions(await fetchBtcAddressTransactions(btcBase, address.address, fetchImpl), {
          address: address.address,
          tipHeight: btcTip,
        });
      } else {
        if (!alchemyUrl || evmTip === null) continue;
        const chain = address.chain as Extract<CryptoDepositChain, "ETH" | "USDT">;
        const payload = await fetchAlchemyTransfers(alchemyUrl, { address: address.address, chain, usdtContract: settings.usdtContract }, fetchImpl);
        payments = parseAlchemyTransfers(payload, { chain, address: address.address, usdtContract: settings.usdtContract, tipBlock: evmTip });
      }
    } catch (error) {
      providerErrors.push(`${address.chain} ${address.address.slice(0, 12)}…: ${error instanceof Error ? error.message : "unknown"}`);
      continue;
    }
    polled += 1;
    for (const payment of payments) {
      // Reject an absurd value before it is ever stored (on-chain sanity cap).
      if (!isWithinCryptoDepositCap(payment.chain, payment.amountMinor)) {
        providerErrors.push(`${payment.chain} ${payment.txHash.slice(0, 12)}…: amount exceeds the per-payment safety cap and was ignored.`);
        continue;
      }
      try {
        const { deposit, created } = await record({
          userId: address.userId,
          chain: payment.chain,
          txHash: payment.txHash,
          logIndex: payment.logIndex,
          amountMinor: payment.amountMinor,
          confirmations: payment.confirmations,
          blockNumber: payment.blockNumber ?? undefined,
          fromAddress: payment.fromAddress ?? undefined,
          tokenContract: payment.tokenContract ?? undefined,
        });
        if (created) {
          detected += 1;
          await notify(deposit);
        }
        confirmationUpdates.push({
          chain: payment.chain,
          update: {
            txHash: payment.txHash,
            logIndex: payment.logIndex,
            confirmations: payment.confirmations,
            blockNumber: payment.blockNumber,
          },
        });
      } catch (error) {
        providerErrors.push(`${payment.chain} ${payment.txHash.slice(0, 12)}…: ${error instanceof Error ? error.message : "unknown"}`);
      }
    }
  }

  let confirmed = 0;
  const updatesByChain = new Map<CryptoDepositChain, CryptoDepositConfirmationUpdate[]>();
  for (const entry of confirmationUpdates) {
    const list = updatesByChain.get(entry.chain) ?? [];
    list.push(entry.update);
    updatesByChain.set(entry.chain, list);
  }
  for (const [chain, updates] of updatesByChain) {
    try {
      confirmed += await applyConfirmations(chain, updates);
    } catch (error) {
      providerErrors.push(`${chain} confirmations: ${error instanceof Error ? error.message : "unknown"}`);
    }
  }

  const summary: CryptoDepositWatchSummary = {
    at: new Date(nowMs).toISOString(),
    polled,
    detected,
    confirmed,
    deferred: deferredCount,
    addressCount,
    activeCount,
    providerErrors,
    skipped,
  };
  lastWatchSummary = summary;
  return summary;
}

/**
 * Last completed cycle summary plus a health verdict, for the admin status
 * surface. The provider endpoints are reduced to a host / boolean — the full URL
 * (which can carry an API key) is never returned to the client.
 */
export async function getCryptoDepositWatcherStatus() {
  const disabled = isWatcherDisabled();
  const btcBase = resolveBtcApiBase();
  let btcHost: string | null = null;
  if (btcBase) {
    try {
      btcHost = new URL(btcBase).host;
    } catch {
      btcHost = btcBase;
    }
  }
  let stalledPendingCount = 0;
  if (!disabled) {
    try {
      stalledPendingCount = await countStalledCryptoDeposits(DEFAULT_WATCHER_HEALTH_THRESHOLDS.stalledPendingHours);
    } catch {
      stalledPendingCount = 0;
    }
  }
  const lastCycleAtMs = lastWatchSummary ? Date.parse(lastWatchSummary.at) : Number.NaN;
  const health = assessCryptoDepositWatcherHealth({
    disabled,
    lastCycleAtMs: Number.isFinite(lastCycleAtMs) ? lastCycleAtMs : null,
    providerErrors: lastWatchSummary?.providerErrors ?? [],
    stalledPendingCount,
    nowMs: Date.now(),
  });
  return {
    enabled: !disabled,
    btcConfigured: Boolean(btcBase),
    btcHost,
    evmConfigured: Boolean(resolveAlchemyUrl()),
    maxPerCycle: resolveMaxAddressesPerCycle(),
    trackedAddressCount: polledAtMs.size,
    stalledPendingCount,
    health,
    // Provider endpoints are redacted so an API key embedded in a URL cannot
    // reach the browser through an error string.
    lastCycle: lastWatchSummary
      ? { ...lastWatchSummary, providerErrors: lastWatchSummary.providerErrors.map(redactProviderError) }
      : null,
  };
}
