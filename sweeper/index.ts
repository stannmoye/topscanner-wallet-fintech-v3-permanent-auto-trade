// Program B entry point — the offline crypto sweeper.
//
//   pnpm sweeper            (or: tsx sweeper/index.ts)
//
// Starts the 127.0.0.1-only admin surface, wired to:
//   * the protected config file (BitPay destinations),
//   * live chain reads (balances/fees) and broadcast endpoints,
//   * the read-only address table (for derive-and-verify),
//   * password + TOTP auth.
//
// Environment (see docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md §6–7):
//   SWEEPER_CONFIG_FILE    protected config path (default .crypto-deposit/sweeper.json)
//   SWEEPER_PASSWORD       login password
//   SWEEPER_TOTP_SECRET    base32 TOTP secret (same as the admin portal)
//   SWEEPER_GAS_ADDRESS    public address of the USDT gas wallet (for the preview)
//   SWEEPER_PORT           local port (default 8787)
//   SWEEPER_BTC_API / SWEEPER_ALCHEMY_URL / SWEEPER_USDT_CONTRACT / SWEEPER_ETH_CHAIN_ID
//   SWEEPER_REQUIRE_HARDENING=1  refuse to start unless core dumps are disabled
//   DATABASE_URL           read-only access to crypto_deposit_addresses
//
// This process must NEVER be exposed publicly: it is reached only through an SSH
// tunnel. It refuses to bind to anything but 127.0.0.1.

import "dotenv/config";
import { pathToFileURL } from "node:url";
import { formatUnits } from "ethers";
import { normalizeCryptoDepositChain } from "@shared/crypto-deposits";
import { getRawDbPool } from "../server/db";
import { sweeperAuthFromEnv } from "./auth";
import { createHttpChainReader, type ChainReader } from "./balances";
import { broadcastBtcTx, broadcastEvmTx } from "./broadcast";
import { buildFeeSchedule, resolveSweeperChainEnv, type SweeperChainEnv } from "./chains";
import { confirmDestination, destinationChallenge, loadSweeperConfig, type SweeperConfig } from "./config";
import { assertSweeperHardened } from "./hardening";
import { buildSweepPlan, summarizePlan, type FeeSchedule, type PlanEntry } from "./plan";
import { executeSweep, type StoredAddressRow } from "./sweep";
import { startSweeperServer, type DashboardAccount, type SweeperController } from "./server";
import type { SweepChain } from "./shared";

/** On-chain decimals for display: BTC sats, ETH wei, USDT 6-decimal base units. */
const ONCHAIN_DECIMALS: Record<SweepChain, number> = { BTC: 8, ETH: 18, USDT: 6 };

export const SWEEPER_GAS_ADDRESS_ENV = "SWEEPER_GAS_ADDRESS";
export const SWEEPER_PORT_ENV = "SWEEPER_PORT";
export const DEFAULT_SWEEPER_PORT = 8787;

// ---------------------------------------------------------------------------
// Read-only data access
// ---------------------------------------------------------------------------

async function loadStoredRows(): Promise<StoredAddressRow[]> {
  const pool = await getRawDbPool();
  if (!pool) throw new Error("Database is not available. Set DATABASE_URL so the sweeper can verify addresses.");
  const [rows] = await pool.query<any[]>(
    "SELECT chain, address, derivationIndex FROM crypto_deposit_addresses ORDER BY id ASC LIMIT 1000000",
  );
  return (rows as any[]).map((row) => ({ chain: normalizeCryptoDepositChain(row.chain), derivationIndex: Number(row.derivationIndex ?? 0), address: String(row.address ?? "") }));
}

/** Run `worker` over `items` with bounded concurrency (keeps provider calls polite). */
async function mapLimit<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      results[index] = await worker(items[index]);
    }
  });
  await Promise.all(runners);
  return results;
}

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------

export type SweeperRuntime = {
  config: SweeperConfig;
  chainEnv: SweeperChainEnv;
  reader: ChainReader;
};

/** Resolve config + endpoints + live reader. Throws (fail-closed) on bad config. */
export function createSweeperRuntime(): SweeperRuntime {
  const config = loadSweeperConfig();
  const chainEnv = resolveSweeperChainEnv(config.network);
  const reader = createHttpChainReader({ btcBase: chainEnv.btcApiBase, alchemyUrl: chainEnv.alchemyUrl, usdtContract: chainEnv.usdtContract });
  return { config, chainEnv, reader };
}

type LiveRead = { entries: PlanEntry[]; accounts: DashboardAccount[] };

/** Read live balances for every stored address (never Program A's numbers). */
async function readLive(runtime: SweeperRuntime, rows: StoredAddressRow[]): Promise<LiveRead> {
  const { reader } = runtime;
  const accounts = await mapLimit(rows, 5, async (row): Promise<{ entry: PlanEntry; account: DashboardAccount }> => {
    const base = { chain: row.chain, derivationIndex: row.derivationIndex, address: row.address };
    if (row.chain === "BTC") {
      const utxos = await reader.btcUtxos(row.address);
      const total = utxos.reduce((sum, utxo) => sum + BigInt(utxo.value), 0n);
      return { entry: { ...base, btcUtxos: utxos }, account: { ...base, balanceMinor: total, balanceFormatted: `${formatUnits(total, ONCHAIN_DECIMALS.BTC)} BTC` } };
    }
    if (row.chain === "ETH") {
      const wei = await reader.ethBalanceWei(row.address);
      return { entry: { ...base, ethWei: wei }, account: { ...base, balanceMinor: wei, balanceFormatted: `${formatUnits(wei, ONCHAIN_DECIMALS.ETH)} ETH` } };
    }
    const [usdt, wei] = await Promise.all([reader.usdtBalanceMinor(row.address), reader.ethBalanceWei(row.address)]);
    return { entry: { ...base, usdtMinor: usdt, ethWei: wei }, account: { ...base, balanceMinor: usdt, balanceFormatted: `${formatUnits(usdt, ONCHAIN_DECIMALS.USDT)} USDT` } };
  });
  return { entries: accounts.map((a) => a.entry), accounts: accounts.map((a) => a.account) };
}

async function readFees(reader: ChainReader): Promise<FeeSchedule> {
  const [btcSatPerVb, ethGasPriceWei] = await Promise.all([reader.btcFeeRate(), reader.ethGasPriceWei()]);
  return buildFeeSchedule({ btcSatPerVb, ethGasPriceWei });
}

/** Build the controller the HTTP layer drives. */
export function createSweeperController(runtime: SweeperRuntime = createSweeperRuntime()): SweeperController {
  const { config, chainEnv, reader } = runtime;
  const gasAddress = String(process.env[SWEEPER_GAS_ADDRESS_ENV] ?? "").trim();

  async function planNow(entries: PlanEntry[], fee: FeeSchedule) {
    const gas = gasAddress
      ? { address: gasAddress, balanceWei: await reader.ethBalanceWei(gasAddress), minimumReserveWei: 0n }
      : undefined;
    return buildSweepPlan({ config, entries, fee, gas });
  }

  return {
    async dashboard() {
      const rows = await loadStoredRows();
      const warnings: string[] = [];
      let accounts: DashboardAccount[] = [];
      try {
        accounts = (await readLive(runtime, rows)).accounts.filter((account) => (account.balanceMinor ?? 0n) > 0n);
      } catch (error) {
        warnings.push(`Could not read live balances: ${error instanceof Error ? error.message : String(error)}`);
      }
      return { network: config.network, walletLabel: config.walletLabel, destinations: config.destinations, accounts, warnings };
    },

    async preview() {
      const rows = await loadStoredRows();
      const [{ entries }, fee] = await Promise.all([readLive(runtime, rows), readFees(reader)]);
      const plan = await planNow(entries, fee);
      return {
        plan,
        challenge: { BTC: destinationChallenge(config.destinations.BTC), ETH: destinationChallenge(config.destinations.ETH) },
      };
    },

    async sweep(input) {
      // Destination challenge: the admin must retype first/last 6 of each address.
      if (!confirmDestination(config.destinations.BTC, input.btcChallenge)) {
        return { ok: false, error: "BTC destination confirmation did not match the protected config." };
      }
      if (!confirmDestination(config.destinations.ETH, input.ethChallenge)) {
        return { ok: false, error: "ETH/USDT destination confirmation did not match the protected config." };
      }
      if (!input.mnemonic || !input.mnemonic.trim()) return { ok: false, error: "The deposit seed is required." };

      const rows = await loadStoredRows();
      const [{ entries }, fee] = await Promise.all([readLive(runtime, rows), readFees(reader)]);
      const plan = await planNow(entries, fee);
      const outcome = await executeSweep({
        config,
        plan,
        mnemonic: input.mnemonic,
        storedRows: rows,
        fee,
        ethChainId: chainEnv.ethChainId,
        gas: input.gasPrivateKey ? { privateKey: input.gasPrivateKey } : undefined,
        deps: {
          reader,
          broadcastBtc: (rawHex) => broadcastBtcTx(rawHex, { btcApiBase: chainEnv.btcApiBase, alchemyUrl: chainEnv.alchemyUrl }),
          broadcastEvm: (rawTx) => broadcastEvmTx(rawTx, { btcApiBase: chainEnv.btcApiBase, alchemyUrl: chainEnv.alchemyUrl }),
        },
      });
      // eslint-disable-next-line no-console
      console.log(summarizePlan(plan, (chain, amount) => `${formatUnits(amount, ONCHAIN_DECIMALS[chain])} ${chain}`));
      return { ok: true, outcome };
    },
  };
}

async function main(): Promise<void> {
  // Warn (or, with SWEEPER_REQUIRE_HARDENING=1, refuse) when core dumps are on:
  // a crash could otherwise write the seed to disk.
  await assertSweeperHardened();
  const runtime = createSweeperRuntime();
  const auth = sweeperAuthFromEnv();
  const controller = createSweeperController(runtime);
  const port = Number(process.env[SWEEPER_PORT_ENV]) || DEFAULT_SWEEPER_PORT;
  await startSweeperServer({ auth, controller, port });
  // Only non-secret facts are logged.
  // eslint-disable-next-line no-console
  console.log(`Crypto sweeper listening on http://127.0.0.1:${port} (network: ${runtime.config.network}). Open it through an SSH tunnel.`);
}

const invokedDirectly = process.argv[1] ? import.meta.url === pathToFileURL(process.argv[1]).href : false;
if (invokedDirectly) {
  main().catch((error) => {
    // eslint-disable-next-line no-console
    console.error(`Sweeper failed to start: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
