// Live on-chain balance reads for the sweeper.
//
// The sweeper NEVER trusts the web application's numbers: every balance and fee
// shown on the preview and used to build a transaction is read live from the
// chain (mempool.space/Blockstream for BTC, Alchemy for ETH/USDT). The parsing
// functions are pure so they can be unit-tested without a network, and the HTTP
// reader is injectable for tests.

import { normalizeCryptoAddress } from "@shared/crypto-deposits";

export type FetchLike = (
  url: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown>; text?: () => Promise<string> }>;

export type BtcUtxo = { txid: string; vout: number; value: number; confirmed: boolean };

export type ChainReader = {
  /** Confirmed + unconfirmed spendable UTXOs for a BTC address. */
  btcUtxos(address: string): Promise<BtcUtxo[]>;
  /** Recommended BTC fee rate in sat/vB. */
  btcFeeRate(): Promise<number>;
  /** ETH balance in wei. */
  ethBalanceWei(address: string): Promise<bigint>;
  /** USDT (ERC-20) balance in 6-decimal minor units. */
  usdtBalanceMinor(address: string): Promise<bigint>;
  /** Current ETH gas price in wei. */
  ethGasPriceWei(): Promise<bigint>;
  /** Next nonce for an EVM sender (transactions already sent from it). */
  evmNonce(address: string): Promise<number>;
};

// ---------------------------------------------------------------------------
// Pure parsers
// ---------------------------------------------------------------------------

/** Parse mempool.space `/api/address/:addr/utxo` into a clean UTXO list. */
export function parseBtcUtxos(payload: unknown): BtcUtxo[] {
  if (!Array.isArray(payload)) throw new Error("Unexpected BTC UTXO payload.");
  const utxos: BtcUtxo[] = [];
  for (const entry of payload as Array<Record<string, unknown>>) {
    const txid = String(entry?.txid ?? "");
    if (!/^[0-9a-fA-F]{64}$/.test(txid)) continue;
    const vout = Number(entry?.vout);
    const value = Number((entry?.value as number) ?? NaN);
    if (!Number.isInteger(vout) || vout < 0 || !Number.isSafeInteger(value) || value <= 0) continue;
    const confirmed = Boolean((entry?.status as Record<string, unknown> | undefined)?.confirmed);
    utxos.push({ txid, vout, value, confirmed });
  }
  return utxos;
}

/** Parse the mempool.space recommended-fees payload (sat/vB). */
export function parseBtcFeeRate(payload: unknown): number {
  const value = Number((payload as Record<string, unknown> | null)?.halfHourFee ?? (payload as Record<string, unknown> | null)?.hourFee);
  if (!Number.isFinite(value) || value <= 0) throw new Error("Could not read a BTC fee rate.");
  return Math.ceil(value);
}

/** Parse a JSON-RPC hex quantity (e.g. a balance) into a non-negative bigint. */
export function parseHexQuantity(payload: unknown): bigint {
  const result = (payload as Record<string, unknown> | null)?.result;
  if (typeof result !== "string" || !/^0x[0-9a-fA-F]+$/.test(result)) {
    throw new Error("Expected a hex quantity from the provider.");
  }
  return BigInt(result);
}

/** Build the `balanceOf(address)` calldata for an ERC-20. */
export function usdtBalanceOfCallData(address: string): string {
  const clean = address.trim().toLowerCase().replace(/^0x/, "");
  if (!/^[0-9a-f]{40}$/.test(clean)) throw new Error("Invalid ERC-20 holder address.");
  return `0x70a08231${clean.padStart(64, "0")}`;
}

// ---------------------------------------------------------------------------
// HTTP reader
// ---------------------------------------------------------------------------

export type HttpChainReaderOptions = {
  btcBase: string;
  alchemyUrl: string;
  usdtContract: string;
  fetchImpl?: FetchLike;
};

async function alchemyRpc(url: string, method: string, params: unknown[], fetchImpl: FetchLike): Promise<unknown> {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!response.ok) throw new Error(`Provider ${method} failed with status ${response.status}.`);
  const payload = (await response.json()) as Record<string, unknown>;
  if (payload?.error) throw new Error(`Provider ${method} error: ${JSON.stringify(payload.error)}`);
  return payload;
}

export function createHttpChainReader(options: HttpChainReaderOptions): ChainReader {
  const fetchImpl: FetchLike = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  const btcBase = options.btcBase.replace(/\/+$/, "");
  return {
    async btcUtxos(address) {
      const response = await fetchImpl(`${btcBase}/api/address/${encodeURIComponent(address)}/utxo`);
      if (!response.ok) throw new Error(`BTC UTXO lookup failed with status ${response.status}.`);
      return parseBtcUtxos(await response.json());
    },
    async btcFeeRate() {
      const response = await fetchImpl(`${btcBase}/api/v1/fees/recommended`);
      if (!response.ok) throw new Error(`BTC fee lookup failed with status ${response.status}.`);
      return parseBtcFeeRate(await response.json());
    },
    async ethBalanceWei(address) {
      const payload = await alchemyRpc(options.alchemyUrl, "eth_getBalance", [normalizeCryptoAddress("ETH", address), "latest"], fetchImpl);
      return parseHexQuantity(payload);
    },
    async usdtBalanceMinor(address) {
      const payload = await alchemyRpc(
        options.alchemyUrl,
        "eth_call",
        [{ to: options.usdtContract, data: usdtBalanceOfCallData(address) }, "latest"],
        fetchImpl,
      );
      return parseHexQuantity(payload);
    },
    async ethGasPriceWei() {
      const payload = await alchemyRpc(options.alchemyUrl, "eth_gasPrice", [], fetchImpl);
      return parseHexQuantity(payload);
    },
    async evmNonce(address) {
      const payload = await alchemyRpc(options.alchemyUrl, "eth_getTransactionCount", [normalizeCryptoAddress("ETH", address), "pending"], fetchImpl);
      const quantity = parseHexQuantity(payload);
      if (quantity > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("EVM nonce is unexpectedly large.");
      return Number(quantity);
    },
  };
}
