// Sweep planner (pure).
//
// Turns live balances + a fee schedule into a reviewable plan: exactly what
// would be sent, from where, to where (always the protected BitPay destination),
// and the fee for each transaction. Nothing here signs, touches a key or talks
// to a network, so the decision logic is fully unit-testable and fails closed.
//
// Dust and minimums mean a plan can legitimately contain only "blocked" lines —
// the sweeper then sends nothing.

import type { SweeperConfig } from "./config";
import { destinationFor } from "./config";
import type { SweepChain, SweepLine, SweepPlan, SweepPreview, SweeperNetwork } from "./shared";
import type { BtcUtxo } from "./balances";

/** Default Bitcoin dust limit (satoshis) for a p2wpkh output. */
export const BTC_DUST_SATS = 546n;
/** Default minimum ETH worth sweeping (0.0001 ETH). */
export const ETH_MIN_SWEEP_WEI = 100_000_000_000_000n;

export type FeeSchedule = {
  /** BTC fee rate in sat/vB (from the provider). */
  btcSatPerVb: number;
  /** BTC transaction virtual size model. */
  btcTxBaseVb: number;
  btcTxInputVb: number;
  btcTxOutputVb: number;
  /** Current ETH gas price in wei. */
  ethGasPriceWei: bigint;
  /** Gas used by a plain ETH transfer (21000). */
  ethTransferGas: bigint;
  /** Gas used by a USDT ERC-20 transfer (≈65000). */
  usdtTransferGas: bigint;
};

/** The gas wallet that pays USDT transfer gas, and the ETH it must retain. */
export type GasWallet = { address: string; balanceWei: bigint; minimumReserveWei: bigint };

export type PlanEntry = {
  chain: SweepChain;
  derivationIndex: number;
  address: string;
  /** BTC live UTXOs (confirmed + unconfirmed). */
  btcUtxos?: BtcUtxo[];
  /** ETH live balance in wei. */
  ethWei?: bigint;
  /** USDT live balance in 6-decimal base units. */
  usdtMinor?: bigint;
};

export type PlanOptions = {
  config: SweeperConfig;
  entries: PlanEntry[];
  fee: FeeSchedule;
  gas?: GasWallet;
  btcDustSats?: bigint;
  ethMinSweepWei?: bigint;
};

function btcVsize(fee: FeeSchedule, inputs: number): number {
  return fee.btcTxBaseVb + fee.btcTxInputVb * inputs + fee.btcTxOutputVb;
}

/**
 * Build the sweep plan. Every `to` comes from {@link destinationFor} (the
 * protected config), so a plan can only ever target the configured BitPay
 * addresses. Returns ready lines plus blocked lines with the reason.
 */
export function buildSweepPlan(options: PlanOptions): SweepPlan {
  const { config, fee } = options;
  const dustSats = options.btcDustSats ?? BTC_DUST_SATS;
  const minSweepEthWei = options.ethMinSweepWei ?? ETH_MIN_SWEEP_WEI;
  const lines: SweepLine[] = [];
  const warnings: string[] = [];

  for (const entry of options.entries) {
    if (entry.chain === "BTC") {
      const to = destinationFor(config, "BTC");
      const confirmed = (entry.btcUtxos ?? []).filter((utxo) => utxo.confirmed);
      const spendable = confirmed.reduce((sum, utxo) => sum + BigInt(utxo.value), 0n);
      if (confirmed.length === 0) {
        lines.push({ status: "blocked", chain: "BTC", from: entry.address, reason: "No confirmed Bitcoin funds to sweep." });
        continue;
      }
      const vbytes = BigInt(btcVsize(fee, confirmed.length));
      const feeMinor = vbytes * BigInt(Math.max(1, Math.ceil(fee.btcSatPerVb)));
      const amountMinor = spendable - feeMinor;
      if (amountMinor <= dustSats) {
        lines.push({ status: "blocked", chain: "BTC", from: entry.address, reason: `Balance is dust after fees (${amountMinor} sats).` });
        continue;
      }
      lines.push({ status: "ready", preview: { chain: "BTC", from: entry.address, derivationIndex: entry.derivationIndex, to, amountMinor, feeMinor, inputs: confirmed.length } });
      continue;
    }

    if (entry.chain === "ETH") {
      const to = destinationFor(config, "ETH");
      const balance = entry.ethWei ?? 0n;
      const feeMinor = fee.ethGasPriceWei * fee.ethTransferGas;
      const amountMinor = balance - feeMinor;
      if (amountMinor < minSweepEthWei) {
        lines.push({ status: "blocked", chain: "ETH", from: entry.address, reason: "Balance is below the minimum after gas." });
        continue;
      }
      lines.push({ status: "ready", preview: { chain: "ETH", from: entry.address, derivationIndex: entry.derivationIndex, to, amountMinor, feeMinor } });
      continue;
    }

    // USDT (ERC-20): the deposit address holds tokens but likely no ETH for gas.
    const to = destinationFor(config, "USDT");
    const tokenMinor = entry.usdtMinor ?? 0n;
    if (tokenMinor <= 0n) {
      lines.push({ status: "blocked", chain: "USDT", from: entry.address, reason: "No USDT balance to sweep." });
      continue;
    }
    const requiredGasWei = fee.ethGasPriceWei * fee.usdtTransferGas;
    const existingEth = entry.ethWei ?? 0n;
    const topUpWei = existingEth >= requiredGasWei ? 0n : requiredGasWei - existingEth;
    if (topUpWei > 0n) {
      const available = options.gas ? options.gas.balanceWei - options.gas.minimumReserveWei : 0n;
      if (!options.gas || available < topUpWei) {
        lines.push({ status: "blocked", chain: "USDT", from: entry.address, reason: "The gas wallet has insufficient ETH to cover the USDT transfer." });
        continue;
      }
      warnings.push(`USDT from ${entry.address} needs a ${topUpWei} wei gas top-up from the gas wallet.`);
    }
    lines.push({ status: "ready", preview: { chain: "USDT", from: entry.address, derivationIndex: entry.derivationIndex, to, amountMinor: tokenMinor, feeMinor: requiredGasWei, gasTopUpWei: topUpWei } });

    // Sweep any leftover ETH (after the transfer) if it is worth more than dust.
    const leftover = existingEth + topUpWei - requiredGasWei;
    const ethSweepFee = fee.ethGasPriceWei * fee.ethTransferGas;
    const leftoverNet = leftover - ethSweepFee;
    if (leftoverNet >= minSweepEthWei) {
      lines.push({ status: "ready", preview: { chain: "ETH", from: entry.address, derivationIndex: entry.derivationIndex, to: destinationFor(config, "ETH"), amountMinor: leftoverNet, feeMinor: ethSweepFee, advisory: true, note: "Leftover gas ETH (after the USDT transfer confirms)" } });
    }
  }

  const readyCount = lines.filter((line) => line.status === "ready").length;
  return {
    network: config.network,
    lines,
    readyCount,
    blockedCount: lines.length - readyCount,
    warnings,
  };
}

/** Human summary of a plan, for the preview screen and CLI. */
export function summarizePlan(plan: SweepPlan, format: (chain: SweepChain, amount: bigint) => string): string {
  const rows = plan.lines.map((line) => {
    if (line.status === "blocked") return `BLOCKED  ${line.chain} ${line.from}: ${line.reason}`;
    const p: SweepPreview = line.preview;
    const note = p.note ? ` (${p.note})` : "";
    const inputs = p.inputs ? `, ${p.inputs} input(s)` : "";
    return `READY    ${p.chain} ${p.from} -> ${p.to}: ${format(p.chain, p.amountMinor)} (fee ${format(p.chain, p.feeMinor)}${inputs})${note}`;
  });
  return [`Sweep plan (${plan.network}): ${plan.readyCount} ready, ${plan.blockedCount} blocked`, ...rows, ...plan.warnings.map((w) => `WARN     ${w}`)].join("\n");
}

export type { SweeperNetwork };
