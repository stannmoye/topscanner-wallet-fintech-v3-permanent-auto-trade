// Transaction broadcast for the sweeper's one-time helper.
//
// Broadcasting is deliberately separate from signing: `sweep.ts` signs offline,
// then calls these helpers. Both helpers verify the returned id and fail closed
// (a malformed or empty provider reply is an error, never a silent success).

import type { FetchLike } from "./balances";

export type BroadcastOptions = {
  /** BTC REST base (mempool.space). */
  btcApiBase: string;
  /** Alchemy JSON-RPC endpoint. */
  alchemyUrl: string;
  fetchImpl?: FetchLike;
};

function resolveFetch(fetchImpl?: FetchLike): FetchLike {
  const impl = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
  if (typeof impl !== "function") throw new Error("No fetch implementation is available to broadcast.");
  return impl;
}

/** Broadcast a raw BTC transaction. Returns the txid reported by the node. */
export async function broadcastBtcTx(rawHex: string, options: BroadcastOptions): Promise<string> {
  const fetchImpl = resolveFetch(options.fetchImpl);
  const base = options.btcApiBase.replace(/\/+$/, "");
  const response = await fetchImpl(`${base}/api/tx`, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: rawHex,
  });
  if (!response.ok) throw new Error(`BTC broadcast failed with status ${response.status}.`);
  const text = (await response.text?.()) ?? "";
  const txid = String(text).trim();
  if (!/^[0-9a-fA-F]{64}$/.test(txid)) throw new Error("BTC broadcast did not return a transaction id.");
  return txid.toLowerCase();
}

/** Broadcast a signed EVM transaction. Returns the reported tx hash. */
export async function broadcastEvmTx(rawTx: string, options: BroadcastOptions): Promise<string> {
  const fetchImpl = resolveFetch(options.fetchImpl);
  const response = await fetchImpl(options.alchemyUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: [rawTx] }),
  });
  if (!response.ok) throw new Error(`EVM broadcast failed with status ${response.status}.`);
  const payload = (await response.json()) as { result?: unknown; error?: unknown };
  if (payload?.error) throw new Error(`EVM broadcast rejected: ${JSON.stringify(payload.error)}`);
  const hash = payload?.result;
  if (typeof hash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error("EVM broadcast did not return a transaction hash.");
  return hash.toLowerCase();
}
