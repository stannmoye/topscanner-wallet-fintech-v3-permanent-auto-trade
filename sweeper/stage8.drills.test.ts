// Stage 8 — failure drills for the money path (offline, no network, no funds).
//
// These reproduce, deterministically, the accidents that cost money if the
// sweeper gets them wrong:
//
//   * the process dies mid-sweep (after one line was broadcast) — re-running
//     must never double-send what already moved;
//   * a wrong seed is typed — nothing may be signed or broadcast;
//   * a rehearsal (dry run) — every line is signed but NOTHING is broadcast;
//   * a tampered destination — the code-level allow-list refuses before signing.
//
// They mirror `sweeper.test.ts`'s fixtures. Real testnet/mainnet drills (which
// need a network and funds) are documented in docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md.

import { describe, expect, it, vi } from "vitest";
import {
  destinationFor,
  parseSweeperConfig,
  type SweeperConfig,
} from "./config";
import type { FeeSchedule } from "./plan";
import { buildSweepPlan } from "./plan";
import { deriveKeys, btcAddressAt, evmAddressAt, wipeKeys } from "./seed";
import { executeSweep, type StoredAddressRow } from "./sweep";
import type { ChainReader, BtcUtxo } from "./balances";
import { buildFeeSchedule } from "./chains";
import type { SweepPlan } from "./shared";

const SEED_A = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const SEED_WRONG = "legal winner thank year wave sausage worth useful legal winner thank yellow";

const BTC_DEST = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const ETH_DEST = "0x1111111111111111111111111111111111111111";
const BTC_UTXO: BtcUtxo = { txid: "d".repeat(64), vout: 0, value: 200_000, confirmed: true };

function baseConfig(overrides: Partial<SweeperConfig> = {}): SweeperConfig {
  return { version: 1, network: "mainnet", walletLabel: "BitPay", destinations: { BTC: BTC_DEST, ETH: ETH_DEST }, ...overrides };
}

function fee(): FeeSchedule {
  return buildFeeSchedule({ btcSatPerVb: 10, ethGasPriceWei: 20_000_000_000n });
}

function reader(over: { btcUtxos?: Record<string, BtcUtxo[]>; eth?: Record<string, bigint> } = {}): ChainReader {
  return {
    async btcUtxos(address) {
      return over.btcUtxos?.[address] ?? [];
    },
    async btcFeeRate() {
      return 10;
    },
    async ethBalanceWei(address) {
      return over.eth?.[address] ?? 0n;
    },
    async usdtBalanceMinor() {
      return 0n;
    },
    async ethGasPriceWei() {
      return 20_000_000_000n;
    },
    async evmNonce() {
      return 0;
    },
  };
}

function storedRows(seed: string): StoredAddressRow[] {
  const keys = deriveKeys(seed, "mainnet");
  try {
    const rows: StoredAddressRow[] = [];
    for (let index = 0; index < 3; index += 1) {
      rows.push({ chain: "BTC", derivationIndex: index, address: btcAddressAt(keys, index) });
      rows.push({ chain: "ETH", derivationIndex: index, address: evmAddressAt(keys, index) });
      rows.push({ chain: "USDT", derivationIndex: index, address: evmAddressAt(keys, index) });
    }
    return rows;
  } finally {
    wipeKeys(keys);
  }
}

function addresses(seed: string): { btc: string; eth: string } {
  const keys = deriveKeys(seed, "mainnet");
  try {
    return { btc: btcAddressAt(keys, 0), eth: evmAddressAt(keys, 0) };
  } finally {
    wipeKeys(keys);
  }
}

describe("Stage 8 drill — a wrong seed is typed", () => {
  it("aborts with nothing signed or sent when the typed seed does not match the stored addresses", async () => {
    const { btc, eth } = addresses(SEED_A);
    const plan = buildSweepPlan({
      config: baseConfig(),
      fee: fee(),
      entries: [
        { chain: "BTC", derivationIndex: 0, address: btc, btcUtxos: [BTC_UTXO] },
        { chain: "ETH", derivationIndex: 0, address: eth, ethWei: 10n ** 16n },
      ],
    });
    const broadcastBtc = vi.fn(async () => "f".repeat(64));
    const broadcastEvm = vi.fn(async () => `0x${"e".repeat(64)}`);

    const outcome = await executeSweep({
      config: baseConfig(),
      plan,
      mnemonic: SEED_WRONG,
      storedRows: storedRows(SEED_A),
      fee: fee(),
      ethChainId: 1,
      deps: { reader: reader({ btcUtxos: { [btc]: [BTC_UTXO] }, eth: { [eth]: 10n ** 16n } }), broadcastBtc, broadcastEvm },
    });

    expect(outcome.status).toBe("aborted");
    expect(outcome.transactions).toHaveLength(0);
    expect(outcome.mismatches.length).toBeGreaterThan(0);
    expect(broadcastBtc).not.toHaveBeenCalled();
    expect(broadcastEvm).not.toHaveBeenCalled();
  });
});

describe("Stage 8 drill — the process dies mid-sweep", () => {
  it("never double-sends an already-broadcast line when re-run after a crash", async () => {
    const { btc, eth } = addresses(SEED_A);
    const rows = storedRows(SEED_A);

    // Pass 1 — the BTC line is broadcast, then the process is killed before the
    // ETH line. We model this by sweeping only BTC first.
    const broadcastBtc = vi.fn(async () => "f".repeat(64));
    const broadcastEvm = vi.fn(async () => `0x${"e".repeat(64)}`);
    const first = await executeSweep({
      config: baseConfig(),
      plan: buildSweepPlan({
        config: baseConfig(),
        fee: fee(),
        entries: [{ chain: "BTC", derivationIndex: 0, address: btc, btcUtxos: [BTC_UTXO] }],
      }),
      mnemonic: SEED_A,
      storedRows: rows,
      fee: fee(),
      ethChainId: 1,
      deps: { reader: reader({ btcUtxos: { [btc]: [BTC_UTXO] } }), broadcastBtc, broadcastEvm },
    });
    expect(first.status).toBe("sent");
    expect(broadcastBtc).toHaveBeenCalledTimes(1);

    // Pass 2 — after the restart the operator rebuilds the plan from LIVE
    // balances. The BTC UTXO has been spent, the ETH balance remains.
    const afterCrash = reader({ btcUtxos: { [btc]: [] }, eth: { [eth]: 10n ** 16n } });
    const rebuilt = buildSweepPlan({
      config: baseConfig(),
      fee: fee(),
      entries: [
        { chain: "BTC", derivationIndex: 0, address: btc, btcUtxos: [] },
        { chain: "ETH", derivationIndex: 0, address: eth, ethWei: 10n ** 16n },
      ],
    });
    const second = await executeSweep({
      config: baseConfig(),
      plan: rebuilt,
      mnemonic: SEED_A,
      storedRows: rows,
      fee: fee(),
      ethChainId: 1,
      deps: { reader: afterCrash, broadcastBtc, broadcastEvm },
    });

    // BTC is now blocked (nothing left to sweep) — it is NEVER broadcast twice.
    expect(second.status).toBe("sent");
    expect(second.transactions.map((t) => t.chain)).toEqual(["ETH"]);
    expect(broadcastBtc).toHaveBeenCalledTimes(1);
    expect(broadcastEvm).toHaveBeenCalledTimes(1);
  });
});

describe("Stage 8 drill — a rehearsal never moves money", () => {
  it("signs every ready line in a dry run but broadcasts nothing", async () => {
    const { btc, eth } = addresses(SEED_A);
    const broadcastBtc = vi.fn(async () => "f".repeat(64));
    const broadcastEvm = vi.fn(async () => `0x${"e".repeat(64)}`);
    const outcome = await executeSweep({
      config: baseConfig(),
      plan: buildSweepPlan({
        config: baseConfig(),
        fee: fee(),
        entries: [
          { chain: "BTC", derivationIndex: 0, address: btc, btcUtxos: [BTC_UTXO] },
          { chain: "ETH", derivationIndex: 0, address: eth, ethWei: 10n ** 16n },
        ],
      }),
      mnemonic: SEED_A,
      storedRows: storedRows(SEED_A),
      fee: fee(),
      ethChainId: 1,
      dryRun: true,
      deps: { reader: reader({ btcUtxos: { [btc]: [BTC_UTXO] }, eth: { [eth]: 10n ** 16n } }), broadcastBtc, broadcastEvm },
    });
    expect(outcome.status).toBe("dry-run");
    expect(outcome.transactions).toHaveLength(2);
    expect(outcome.transactions.every((t) => typeof t.rawTx === "string" && t.rawTx.length > 0)).toBe(true);
    expect(broadcastBtc).not.toHaveBeenCalled();
    expect(broadcastEvm).not.toHaveBeenCalled();
  });
});

describe("Stage 8 drill — a tampered destination is refused", () => {
  it("refuses to sign when a plan line targets anything but the configured BitPay wallet", async () => {
    const { btc } = addresses(SEED_A);
    const tampered: SweepPlan = {
      network: "mainnet",
      readyCount: 1,
      blockedCount: 0,
      warnings: [],
      lines: [
        {
          status: "ready",
          preview: {
            chain: "BTC",
            from: btc,
            derivationIndex: 0,
            to: "bc1qattacker0000000000000000000000000000000",
            amountMinor: 100_000n,
            feeMinor: 1_000n,
          },
        },
      ],
    };
    const broadcastBtc = vi.fn(async () => "f".repeat(64));
    await expect(
      executeSweep({
        config: baseConfig(),
        plan: tampered,
        mnemonic: SEED_A,
        storedRows: storedRows(SEED_A),
        fee: fee(),
        ethChainId: 1,
        deps: { reader: reader({ btcUtxos: { [btc]: [BTC_UTXO] } }), broadcastBtc, broadcastEvm: vi.fn() },
      }),
    ).rejects.toThrow(/Refusing/);
    expect(broadcastBtc).not.toHaveBeenCalled();
  });

  it("the routed USDT destination is always the configured ETH/BitPay address", () => {
    const config = parseSweeperConfig(JSON.stringify(baseConfig()));
    expect(destinationFor(config, "USDT")).toBe(ETH_DEST);
    expect(destinationFor(config, "BTC")).toBe(BTC_DEST);
  });
});
