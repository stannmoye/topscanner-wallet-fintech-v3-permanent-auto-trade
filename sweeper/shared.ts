// Shared types for the offline sweeper (Program B).
//
// The sweeper is a SEPARATE process from the web application. It binds to
// 127.0.0.1 only (reach it through an SSH tunnel), never runs inside the web
// server, and is the only thing that ever holds a seed or signs a transaction.

export type SweeperNetwork = "mainnet" | "testnet";

export type SweepChain = "BTC" | "ETH" | "USDT";

/**
 * A transaction the sweeper intends to broadcast, described before signing so
 * the administrator can review every destination and fee (the "preview" step).
 *
 * Amounts are exact bigints in ON-CHAIN units: BTC = satoshis, ETH = wei,
 * USDT = 6-decimal base units. No floating point is ever involved.
 */
export type SweepPreview = {
  chain: SweepChain;
  /** Deposit address being swept (a customer's address). */
  from: string;
  derivationIndex: number;
  /** BitPay destination (from the protected config). */
  to: string;
  /** Amount moved, in on-chain units. */
  amountMinor: bigint;
  /** Network fee, in on-chain units. */
  feeMinor: bigint;
  /** BTC only: number of UTXOs spent. */
  inputs?: number;
  /** USDT only: ETH (wei) sent from the gas wallet to enable the transfer. */
  gasTopUpWei?: bigint;
  /**
   * Advisory-only line: shown on the preview but not sent in this pass (e.g.
   * leftover gas ETH, which is swept once the USDT transfer has confirmed).
   */
  advisory?: boolean;
  /** Human note shown on the preview. */
  note?: string;
};

/** One row of the sweep preview. */
export type SweepLine =
  | { status: "ready"; preview: SweepPreview }
  | { status: "blocked"; chain: SweepChain; from: string; reason: string };

export type SweepPlan = {
  network: SweeperNetwork;
  lines: SweepLine[];
  /** Count of sendable lines. */
  readyCount: number;
  blockedCount: number;
  warnings: string[];
};
