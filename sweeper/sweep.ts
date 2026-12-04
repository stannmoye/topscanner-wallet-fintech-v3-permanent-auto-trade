// The sweeper's one-time execution core.
//
// This is the single function that turns a reviewed plan + a typed seed into
// broadcast transactions. It is built so the money-critical decisions are
// testable without a network or a real key:
//
//   1. Enforce the destination allow-list in code (never trust the UI).
//   2. Derive every address from the typed seed and compare it to the stored
//      addresses. ANY mismatch aborts and NOTHING is sent.
//   3. Sign every ready line offline and broadcast it.
//   4. Wipe the derived keys from memory in a `finally`.
//
// USDT is handled in the documented three steps: top up gas from the gas wallet,
// (wait for it), transfer the USDT, then leave the leftover ETH for a follow-up
// sweep (shown as a deferred line, never sent blind).

import { Wallet } from "ethers";
import { normalizeCryptoAddress } from "@shared/crypto-deposits";
import type { FeeSchedule } from "./plan";
import type { SweeperConfig } from "./config";
import { assertDestinationsAllowed, destinationFor } from "./config";
import type { ChainReader } from "./balances";
import { deriveKeys, evmPrivateKeyAt, verifySeedWithKeys, wipeKeys, type SeedMismatch } from "./seed";
import { encodeUsdtTransfer, signBtcSweep, signEvmTransaction } from "./sign";
import type { SweepChain, SweepPreview } from "./shared";

export type StoredAddressRow = { chain: SweepChain; derivationIndex: number; address: string };

export type SweepDeps = {
  /** Live chain reads (never the web app's numbers). */
  reader: ChainReader;
  /** Broadcast a raw BTC transaction, returning its txid. */
  broadcastBtc: (rawHex: string) => Promise<string>;
  /** Broadcast a signed EVM transaction, returning its hash. */
  broadcastEvm: (rawTx: string) => Promise<string>;
  /**
   * Wait until `address` holds at least `minWei` ETH. Defaults to polling the
   * live reader; injectable so tests do not sleep.
   */
  waitForEth?: (address: string, minWei: bigint) => Promise<void>;
};

export type ExecuteSweepInput = {
  config: SweeperConfig;
  plan: import("./shared").SweepPlan;
  mnemonic: string;
  /** Every stored address, for derive-and-verify. */
  storedRows: StoredAddressRow[];
  /** The exact fee schedule the preview was built with. */
  fee: FeeSchedule;
  /** EVM chain id used for EIP-155 replay protection. */
  ethChainId: number;
  /** Gas wallet key (required only when a USDT line needs a top-up). */
  gas?: { privateKey: string };
  deps: SweepDeps;
  /** Sign but do not broadcast (used for drills and tests). */
  dryRun?: boolean;
};

export type SweepTransaction = {
  chain: SweepChain;
  kind: "sweep" | "gas-topup" | "usdt-transfer";
  from: string;
  to: string;
  /** On-chain units (BTC sats, ETH wei, USDT 6-decimal base units). */
  amountMinor: bigint;
  txHash: string;
  /** Present on a dry run so the raw transaction can be inspected. */
  rawTx?: string;
};

export type SweepOutcome = {
  status: "sent" | "dry-run" | "aborted";
  transactions: SweepTransaction[];
  /** Advisory lines (e.g. leftover gas ETH) intentionally not sent this pass. */
  deferred: Array<{ chain: SweepChain; from: string; reason: string }>;
  /** Lines that could not be sent (blocked reasons, missing gas wallet). */
  skipped: Array<{ chain: SweepChain; from: string; reason: string }>;
  mismatches: SeedMismatch[];
  warnings: string[];
};

function groupByChain(rows: StoredAddressRow[]) {
  const grouped: Partial<Record<SweepChain, Array<{ derivationIndex: number; address: string }>>> = {};
  for (const row of rows) (grouped[row.chain] ??= []).push({ derivationIndex: row.derivationIndex, address: row.address });
  return grouped;
}

/** Default wait: poll the live reader until the address holds enough ETH. */
function defaultWaitForEth(reader: ChainReader, timeoutMs = 15 * 60_000, intervalMs = 15_000): (address: string, minWei: bigint) => Promise<void> {
  return async (address, minWei) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if ((await reader.ethBalanceWei(address)) >= minWei) return;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
    throw new Error(`Timed out waiting for a gas top-up to reach ${address}.`);
  };
}

/**
 * Execute a sweep. Fail-closed: any precondition failure (mismatched seed, no
 * allowed destination, missing gas wallet) leaves funds untouched.
 */
export async function executeSweep(input: ExecuteSweepInput): Promise<SweepOutcome> {
  const { config, plan, fee, ethChainId, deps } = input;
  const transactions: SweepTransaction[] = [];
  const deferred: SweepOutcome["deferred"] = [];
  const skipped: SweepOutcome["skipped"] = [];
  const warnings = [...plan.warnings];

  if (plan.network !== config.network) {
    throw new Error(`Plan network (${plan.network}) does not match the sweeper config network (${config.network}).`);
  }

  const ready = plan.lines.filter((line): line is { status: "ready"; preview: SweepPreview } => line.status === "ready");
  for (const line of plan.lines) {
    if (line.status === "blocked") skipped.push({ chain: line.chain, from: line.from, reason: line.reason });
  }

  // 1. Enforce the destination allow-list in code for every send we might make.
  assertDestinationsAllowed(
    config,
    ready.filter((line) => !line.preview.advisory).map((line) => ({ chain: line.preview.chain, to: line.preview.to })),
  );

  const keys = deriveKeys(input.mnemonic, config.network);
  try {
    // 2. Derive-and-verify: any single mismatch aborts the whole sweep.
    const verification = verifySeedWithKeys(keys, groupByChain(input.storedRows));
    if (!verification.ok) {
      return { status: "aborted", transactions: [], deferred: [], skipped, mismatches: verification.mismatches, warnings };
    }
    if (verification.checked === 0) {
      warnings.push("No stored addresses were available to verify the seed against.");
    }

    const waitForEth = deps.waitForEth ?? defaultWaitForEth(deps.reader);
    const gasWallet = input.gas ? new Wallet(input.gas.privateKey) : null;

    // 3. Sign + broadcast each ready line.
    for (const line of ready) {
      const preview = line.preview;
      if (preview.advisory) {
        deferred.push({ chain: preview.chain, from: preview.from, reason: preview.note ?? "Deferred to a follow-up sweep." });
        continue;
      }

      if (preview.chain === "BTC") {
        const utxos = (await deps.reader.btcUtxos(preview.from)).filter((utxo) => utxo.confirmed);
        if (utxos.length === 0) {
          skipped.push({ chain: "BTC", from: preview.from, reason: "No confirmed UTXOs are available right now." });
          continue;
        }
        const signed = signBtcSweep({ keys, index: preview.derivationIndex, utxos, to: preview.to, feeRateSatPerVb: fee.btcSatPerVb });
        const txHash = input.dryRun ? signed.txHash : await deps.broadcastBtc(signed.rawHex);
        const sweptMinor = utxos.reduce((sum, utxo) => sum + BigInt(utxo.value), 0n) - BigInt(signed.feeSats);
        transactions.push({ chain: "BTC", kind: "sweep", from: preview.from, to: preview.to, amountMinor: sweptMinor, txHash, rawTx: input.dryRun ? signed.rawHex : undefined });
        continue;
      }

      if (preview.chain === "ETH") {
        const nonce = await deps.reader.evmNonce(preview.from);
        const signed = await signEvmTransaction(evmPrivateKeyAt(keys, preview.derivationIndex), {
          to: preview.to,
          valueWei: preview.amountMinor,
          nonce,
          gasPriceWei: fee.ethGasPriceWei,
          gasLimit: fee.ethTransferGas,
          chainId: ethChainId,
        });
        const txHash = input.dryRun ? signed.txHash : await deps.broadcastEvm(signed.rawTx);
        transactions.push({ chain: "ETH", kind: "sweep", from: preview.from, to: preview.to, amountMinor: preview.amountMinor, txHash, rawTx: input.dryRun ? signed.rawTx : undefined });
        continue;
      }

      // USDT (ERC-20).
      const topUp = preview.gasTopUpWei ?? 0n;
      if (topUp > 0n) {
        if (!gasWallet) {
          skipped.push({ chain: "USDT", from: preview.from, reason: "A gas wallet key is required to fund the USDT transfer." });
          continue;
        }
        const gasAddress = normalizeCryptoAddress("ETH", gasWallet.address);
        const gasNonce = await deps.reader.evmNonce(gasAddress);
        const topUpSigned = await signEvmTransaction(input.gas!.privateKey, {
          to: preview.from,
          valueWei: topUp,
          nonce: gasNonce,
          gasPriceWei: fee.ethGasPriceWei,
          gasLimit: fee.ethTransferGas,
          chainId: ethChainId,
        });
        const topUpHash = input.dryRun ? topUpSigned.txHash : await deps.broadcastEvm(topUpSigned.rawTx);
        transactions.push({ chain: "USDT", kind: "gas-topup", from: gasAddress, to: preview.from, amountMinor: topUp, txHash: topUpHash, rawTx: input.dryRun ? topUpSigned.rawTx : undefined });
        if (!input.dryRun) await waitForEth(preview.from, fee.ethGasPriceWei * fee.usdtTransferGas);
      }
      const usdtNonce = await deps.reader.evmNonce(preview.from);
      const usdtSigned = await signEvmTransaction(evmPrivateKeyAt(keys, preview.derivationIndex), {
        to: destinationFor(config, "USDT"),
        valueWei: 0n,
        data: encodeUsdtTransfer(preview.to, preview.amountMinor),
        nonce: usdtNonce,
        gasPriceWei: fee.ethGasPriceWei,
        gasLimit: fee.usdtTransferGas,
        chainId: ethChainId,
      });
      const usdtHash = input.dryRun ? usdtSigned.txHash : await deps.broadcastEvm(usdtSigned.rawTx);
      transactions.push({ chain: "USDT", kind: "usdt-transfer", from: preview.from, to: preview.to, amountMinor: preview.amountMinor, txHash: usdtHash, rawTx: input.dryRun ? usdtSigned.rawTx : undefined });
    }

    return { status: input.dryRun ? "dry-run" : "sent", transactions, deferred, skipped, mismatches: [], warnings };
  } finally {
    // 4. Wipe the seed-derived keys no matter what happened.
    wipeKeys(keys);
  }
}
