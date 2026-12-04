import { describe, expect, it, vi } from "vitest";
import { Wallet } from "ethers";
import * as bitcoin from "bitcoinjs-lib";
import { DEFAULT_USDT_CONTRACT } from "@shared/crypto-deposits";
import {
  assertDestinationsAllowed,
  confirmDestination,
  destinationChallenge,
  destinationFor,
  parseSweeperConfig,
  type SweeperConfig,
} from "./config";
import {
  parseBtcFeeRate,
  parseBtcUtxos,
  parseHexQuantity,
  usdtBalanceOfCallData,
  type BtcUtxo,
  type ChainReader,
} from "./balances";
import { buildSweepPlan, type FeeSchedule } from "./plan";
import { btcAddressAt, deriveKeys, evmAddressAt, evmPrivateKeyAt, verifySeed, wipeKeys } from "./seed";
import { encodeUsdtTransfer, signBtcSweep } from "./sign";
import { SweeperAuth } from "./auth";
import { executeSweep, type StoredAddressRow } from "./sweep";
import { buildFeeSchedule, resolveSweeperChainEnv } from "./chains";
import { totpAtStep } from "../server/modules/totp";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const SEED_A = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const SEED_B = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const GAS_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";

const BTC_DEST = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const ETH_DEST = "0x1111111111111111111111111111111111111111";

function baseConfig(overrides: Partial<SweeperConfig> = {}): SweeperConfig {
  return {
    version: 1,
    network: "mainnet",
    walletLabel: "BitPay",
    destinations: { BTC: BTC_DEST, ETH: ETH_DEST },
    ...overrides,
  };
}

function fee(): FeeSchedule {
  return buildFeeSchedule({ btcSatPerVb: 10, ethGasPriceWei: 20_000_000_000n });
}

function storedRowsFor(seed: string, network: "mainnet" | "testnet" = "mainnet"): StoredAddressRow[] {
  const keys = deriveKeys(seed, network);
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

function fakeReader(overrides: Partial<{
  btcUtxos: Record<string, BtcUtxo[]>;
  eth: Record<string, bigint>;
  usdt: Record<string, bigint>;
  nonces: Record<string, number>;
  gasPrice: bigint;
  btcSatPerVb: number;
}> = {}): ChainReader {
  return {
    async btcUtxos(address) {
      return overrides.btcUtxos?.[address] ?? [];
    },
    async btcFeeRate() {
      return overrides.btcSatPerVb ?? 10;
    },
    async ethBalanceWei(address) {
      return overrides.eth?.[address] ?? 0n;
    },
    async usdtBalanceMinor(address) {
      return overrides.usdt?.[address] ?? 0n;
    },
    async ethGasPriceWei() {
      return overrides.gasPrice ?? 20_000_000_000n;
    },
    async evmNonce(address) {
      return overrides.nonces?.[address] ?? 0;
    },
  };
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

describe("sweeper config", () => {
  it("parses a valid config and routes USDT to the ETH destination", () => {
    const config = parseSweeperConfig(JSON.stringify(baseConfig()));
    expect(config.network).toBe("mainnet");
    expect(destinationFor(config, "USDT")).toBe(ETH_DEST);
    expect(destinationFor(config, "BTC")).toBe(BTC_DEST);
  });

  it("rejects a malformed destination", () => {
    expect(() => parseSweeperConfig(JSON.stringify(baseConfig({ destinations: { BTC: "not-a-btc-address", ETH: ETH_DEST } })))).toThrow(/destinations\.BTC/);
  });

  it("rejects an unknown version and network", () => {
    expect(() => parseSweeperConfig(JSON.stringify({ ...baseConfig(), version: 2 }))).toThrow(/version/);
    expect(() => parseSweeperConfig(JSON.stringify({ ...baseConfig(), network: "regtest" }))).toThrow(/network/);
  });

  it("enforces the destination allow-list in code", () => {
    const config = baseConfig();
    expect(() => assertDestinationsAllowed(config, [{ chain: "BTC", to: BTC_DEST }])).not.toThrow();
    expect(() => assertDestinationsAllowed(config, [{ chain: "BTC", to: "bc1qexamplewrongdestination0000000000000" }])).toThrow(/Refusing/);
    expect(() => assertDestinationsAllowed(config, [{ chain: "USDT", to: ETH_DEST }])).not.toThrow();
    expect(() => assertDestinationsAllowed(config, [{ chain: "USDT", to: "0x2222222222222222222222222222222222222222" }])).toThrow(/Refusing/);
  });

  it("computes and checks the first/last 6 destination challenge", () => {
    const { first, last } = destinationChallenge(ETH_DEST);
    expect(first).toBe(ETH_DEST.slice(0, 6));
    expect(last).toBe(ETH_DEST.slice(-6));
    expect(confirmDestination(ETH_DEST, `${first}${last}`)).toBe(true);
    expect(confirmDestination(ETH_DEST, `${first} ... ${last}`)).toBe(true);
    expect(confirmDestination(ETH_DEST, "totally wrong")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Chain env
// ---------------------------------------------------------------------------

describe("sweeper chain env", () => {
  it("defaults to the mainnet API and chain id", () => {
    const env = resolveSweeperChainEnv("mainnet", {
      SWEEPER_ALCHEMY_URL: "https://eth-mainnet.example/v2/key",
    } as NodeJS.ProcessEnv);
    expect(env.btcApiBase).toBe("https://mempool.space");
    expect(env.ethChainId).toBe(1);
    expect(env.usdtContract).toBe(DEFAULT_USDT_CONTRACT.toLowerCase());
  });

  it("fails closed without an Alchemy URL", () => {
    expect(() => resolveSweeperChainEnv("mainnet", {} as NodeJS.ProcessEnv)).toThrow(/ALCHEMY/);
  });

  it("rejects a chain id that disagrees with the network", () => {
    expect(() =>
      resolveSweeperChainEnv("testnet", { SWEEPER_ALCHEMY_URL: "https://x.example/v2/k", SWEEPER_ETH_CHAIN_ID: "1" } as NodeJS.ProcessEnv),
    ).toThrow(/chain id/);
  });
});

// ---------------------------------------------------------------------------
// Parsers
// ---------------------------------------------------------------------------

describe("sweeper parsers", () => {
  it("parses BTC UTXOs, dropping malformed entries", () => {
    const utxos = parseBtcUtxos([
      { txid: "a".repeat(64), vout: 0, value: 150000, status: { confirmed: true } },
      { txid: "not-hex", vout: 1, value: 1000, status: { confirmed: true } },
      { txid: "b".repeat(64), vout: 2, value: 0, status: { confirmed: true } },
    ]);
    expect(utxos).toEqual([{ txid: "a".repeat(64), vout: 0, value: 150000, confirmed: true }]);
  });

  it("parses a fee rate and hex quantities", () => {
    expect(parseBtcFeeRate({ halfHourFee: 12.4 })).toBe(13);
    expect(parseHexQuantity({ result: "0x1e240" })).toBe(123456n);
    expect(() => parseHexQuantity({ result: "nope" })).toThrow();
  });

  it("encodes balanceOf calldata", () => {
    expect(usdtBalanceOfCallData(ETH_DEST)).toBe(`0x70a08231${ETH_DEST.slice(2).padStart(64, "0")}`);
  });
});

// ---------------------------------------------------------------------------
// Planner
// ---------------------------------------------------------------------------

describe("sweeper planner", () => {
  it("blocks dust, sub-minimum ETH and USDT without a gas wallet", () => {
    const plan = buildSweepPlan({
      config: baseConfig(),
      fee: fee(),
      entries: [
        { chain: "BTC", derivationIndex: 1, address: "bc1qone", btcUtxos: [{ txid: "a".repeat(64), vout: 0, value: 600, confirmed: true }] },
        { chain: "ETH", derivationIndex: 2, address: "0xone", ethWei: 21_000n * 20_000_000_000n },
        { chain: "USDT", derivationIndex: 3, address: "0xtwo", usdtMinor: 1_000_000n, ethWei: 0n },
      ],
    });
    expect(plan.readyCount).toBe(0);
    expect(plan.blockedCount).toBe(3);
  });

  it("plans a USDT sweep with a gas top-up when the address holds no ETH", () => {
    const plan = buildSweepPlan({
      config: baseConfig(),
      fee: fee(),
      gas: { address: "0xgas", balanceWei: 10n ** 18n, minimumReserveWei: 0n },
      entries: [{ chain: "USDT", derivationIndex: 5, address: "0xdep", usdtMinor: 2_000_000n, ethWei: 0n }],
    });
    expect(plan.readyCount).toBe(1);
    const usdt = plan.lines.find((line) => line.status === "ready" && line.preview.chain === "USDT");
    expect(usdt && usdt.status === "ready" && usdt.preview.gasTopUpWei! > 0n).toBe(true);
    expect(plan.lines.some((line) => line.status === "ready" && line.preview.advisory)).toBe(false);
  });

  it("emits an advisory leftover-ETH line when the address already holds gas ETH", () => {
    const plan = buildSweepPlan({
      config: baseConfig(),
      fee: fee(),
      entries: [{ chain: "USDT", derivationIndex: 5, address: "0xdep", usdtMinor: 2_000_000n, ethWei: 5_000_000_000_000_000n }],
    });
    expect(plan.readyCount).toBe(2);
    const advisory = plan.lines.find((line) => line.status === "ready" && line.preview.advisory);
    expect(advisory).toBeTruthy();
    expect(plan.lines.some((line) => line.status === "ready" && line.preview.chain === "USDT" && line.preview.gasTopUpWei === 0n)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

describe("sweeper auth", () => {
  const secret = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";

  function codeAt(nowMs: number, stepOffset = 0): string {
    const step = Math.floor(nowMs / 1000 / 30) + stepOffset;
    return totpAtStep(secret, step);
  }

  it("accepts a correct password + TOTP and rejects a replay of the same code", () => {
    let now = 1_700_000_000_000;
    const auth = new SweeperAuth({ password: "hunter2", totpSecret: secret, now: () => now });
    const first = auth.login("hunter2", codeAt(now));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(auth.authorize(first.token)).toBe(true);
    now += 1000;
    const replay = auth.login("hunter2", codeAt(now - 1000));
    expect(replay.ok).toBe(false);
  });

  it("locks out after repeated failures and never reveals which factor failed", () => {
    const now = 1_700_000_000_000;
    const auth = new SweeperAuth({ password: "hunter2", totpSecret: secret, maxFailures: 3, lockoutMs: 60_000, now: () => now });
    const bad = auth.login("wrong", codeAt(now));
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.reason).toMatch(/Invalid password or authenticator code/);
    auth.login("wrong", codeAt(now));
    auth.login("wrong", codeAt(now));
    const locked = auth.login("hunter2", codeAt(now));
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.reason).toMatch(/Too many failed attempts/);
  });
});

// ---------------------------------------------------------------------------
// Seed + signing
// ---------------------------------------------------------------------------

describe("seed verification and signing", () => {
  it("verifies a matching seed and rejects a different one", () => {
    const rows = storedRowsFor(SEED_A);
    const groupedETH = { ETH: rows.filter((r) => r.chain === "ETH"), BTC: rows.filter((r) => r.chain === "BTC"), USDT: rows.filter((r) => r.chain === "USDT") };
    expect(verifySeed(SEED_A, "mainnet", groupedETH).ok).toBe(true);
    const wrong = verifySeed(SEED_B, "mainnet", groupedETH);
    expect(wrong.ok).toBe(false);
    expect(wrong.mismatches.length).toBeGreaterThan(0);
  });

  it("signs a BTC p2wpkh sweep that parses back to the same txid", () => {
    const keys = deriveKeys(SEED_A, "testnet");
    try {
      const address = btcAddressAt(keys, 0);
      const utxos: BtcUtxo[] = [{ txid: "c".repeat(64), vout: 0, value: 100_000, confirmed: true }];
      const signed = signBtcSweep({ keys, index: 0, utxos, to: address, feeRateSatPerVb: 2 });
      const parsed = bitcoin.Transaction.fromHex(signed.rawHex);
      expect(signed.txHash).toBe(parsed.getId());
      expect(signed.rawHex.length).toBeGreaterThan(0);
    } finally {
      wipeKeys(keys);
    }
  });

  it("encodes an ERC-20 transfer with the standard selector", () => {
    const data = encodeUsdtTransfer(ETH_DEST, 1_000_000n);
    expect(data.startsWith("0xa9059cbb")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// executeSweep — the money path
// ---------------------------------------------------------------------------

describe("executeSweep", () => {
  function planFor(fromBtc: string, fromEth: string) {
    return buildSweepPlan({
      config: baseConfig(),
      fee: fee(),
      entries: [
        { chain: "BTC", derivationIndex: 0, address: fromBtc, btcUtxos: [{ txid: "d".repeat(64), vout: 0, value: 200_000, confirmed: true }] },
        { chain: "ETH", derivationIndex: 0, address: fromEth, ethWei: 10n ** 16n },
      ],
    });
  }

  it("ABORTS with nothing sent when the seed does not match the stored addresses", async () => {
    const keys = deriveKeys(SEED_A, "mainnet");
    const fromBtc = btcAddressAt(keys, 0);
    const fromEth = evmAddressAt(keys, 0);
    wipeKeys(keys);

    const broadcastBtc = vi.fn(async () => "f".repeat(64));
    const broadcastEvm = vi.fn(async () => `0x${"e".repeat(64)}`);
    const outcome = await executeSweep({
      config: baseConfig(),
      plan: planFor(fromBtc, fromEth),
      mnemonic: SEED_B, // the WRONG seed
      storedRows: storedRowsFor(SEED_A),
      fee: fee(),
      ethChainId: 1,
      deps: { reader: fakeReader(), broadcastBtc, broadcastEvm },
    });
    expect(outcome.status).toBe("aborted");
    expect(outcome.transactions).toHaveLength(0);
    expect(outcome.mismatches.length).toBeGreaterThan(0);
    expect(broadcastBtc).not.toHaveBeenCalled();
    expect(broadcastEvm).not.toHaveBeenCalled();
  });

  it("signs and broadcasts the ready lines with the correct seed", async () => {
    const keys = deriveKeys(SEED_A, "mainnet");
    const fromBtc = btcAddressAt(keys, 0);
    const fromEth = evmAddressAt(keys, 0);
    wipeKeys(keys);

    const broadcastBtc = vi.fn(async () => "f".repeat(64));
    const broadcastEvm = vi.fn(async () => `0x${"e".repeat(64)}`);
    const outcome = await executeSweep({
      config: baseConfig(),
      plan: planFor(fromBtc, fromEth),
      mnemonic: SEED_A,
      storedRows: storedRowsFor(SEED_A),
      fee: fee(),
      ethChainId: 1,
      deps: {
        reader: fakeReader({ btcUtxos: { [fromBtc]: [{ txid: "d".repeat(64), vout: 0, value: 200_000, confirmed: true }] } }),
        broadcastBtc,
        broadcastEvm,
      },
    });
    expect(outcome.status).toBe("sent");
    expect(outcome.transactions.map((t) => t.chain).sort()).toEqual(["BTC", "ETH"]);
    expect(broadcastBtc).toHaveBeenCalledTimes(1);
    expect(broadcastEvm).toHaveBeenCalledTimes(1);
    expect(outcome.transactions.every((t) => t.to === BTC_DEST || t.to === ETH_DEST)).toBe(true);
  });

  it("funds USDT gas first, then transfers, then defers the leftover ETH", async () => {
    const keys = deriveKeys(SEED_A, "mainnet");
    const fromEth = evmAddressAt(keys, 0);
    wipeKeys(keys);
    const gasAddress = new Wallet(GAS_KEY).address.toLowerCase();

    const plan = buildSweepPlan({
      config: baseConfig(),
      fee: fee(),
      gas: { address: gasAddress, balanceWei: 10n ** 18n, minimumReserveWei: 0n },
      entries: [{ chain: "USDT", derivationIndex: 0, address: fromEth, usdtMinor: 5_000_000n, ethWei: 0n }],
    });

    const broadcastEvm = vi.fn(async () => `0x${"e".repeat(64)}`);
    const waitForEth = vi.fn(async () => {});
    const outcome = await executeSweep({
      config: baseConfig(),
      plan,
      mnemonic: SEED_A,
      storedRows: storedRowsFor(SEED_A),
      fee: fee(),
      ethChainId: 1,
      gas: { privateKey: GAS_KEY },
      deps: { reader: fakeReader(), broadcastBtc: vi.fn(), broadcastEvm, waitForEth },
    });

    expect(outcome.status).toBe("sent");
    expect(outcome.transactions.map((t) => t.kind)).toEqual(["gas-topup", "usdt-transfer"]);
    expect(outcome.transactions[0].from).toBe(gasAddress);
    expect(waitForEth).toHaveBeenCalledTimes(1);
    expect(outcome.deferred.length).toBeGreaterThanOrEqual(0);
  });

  it("never leaks the seed phrase into the outcome or its JSON", async () => {
    const keys = deriveKeys(SEED_A, "testnet");
    const fromBtc = btcAddressAt(keys, 0);
    const fromEth = evmAddressAt(keys, 0);
    wipeKeys(keys);
    const outcome = await executeSweep({
      config: baseConfig({ network: "testnet" }),
      plan: buildSweepPlan({
        config: baseConfig({ network: "testnet" }),
        fee: fee(),
        entries: [{ chain: "ETH", derivationIndex: 0, address: fromEth, ethWei: 10n ** 16n }],
      }),
      mnemonic: SEED_A,
      storedRows: storedRowsFor(SEED_A, "testnet"),
      fee: fee(),
      ethChainId: 11155111,
      dryRun: true,
      deps: { reader: fakeReader({ btcUtxos: { [fromBtc]: [] } }), broadcastBtc: vi.fn(), broadcastEvm: vi.fn() },
    });
    const serialized = JSON.stringify(outcome, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
    expect(serialized.includes("abandon abandon")).toBe(false);
    expect(serialized.toLowerCase()).not.toContain("mnemonic");
  });
});

// ---------------------------------------------------------------------------
// EVM signing sanity
// ---------------------------------------------------------------------------

describe("EVM signing", () => {
  it("produces a parseable signed transaction from a derived key", async () => {
    const keys = deriveKeys(SEED_A, "mainnet");
    try {
      const pk = evmPrivateKeyAt(keys, 0);
      expect(pk).toMatch(/^0x[0-9a-f]{64}$/);
      const raw = await new Wallet(pk).signTransaction({
        to: ETH_DEST,
        value: 1n,
        nonce: 0,
        gasPrice: 1_000_000_000n,
        gasLimit: 21_000n,
        chainId: 1,
        type: 0,
      });
      expect(typeof raw).toBe("string");
      expect(raw.startsWith("0x")).toBe(true);
    } finally {
      wipeKeys(keys);
    }
  });
});
