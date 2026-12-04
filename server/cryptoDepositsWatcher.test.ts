import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
  CRYPTO_DEPOSIT_CHAIN_META,
  CRYPTO_DEPOSIT_CHAINS,
  DEFAULT_USDT_CONTRACT,
  type CryptoDepositChain,
} from "@shared/crypto-deposits";
import type {
  CryptoDepositConfirmationUpdate,
  CryptoDepositRow,
  CryptoDepositSettings,
  CryptoDepositChainSetting,
  RecordCryptoDepositInput,
} from "./cryptoDeposits";
import {
  CRYPTO_DEPOSIT_WATCH_DISABLED_ENV,
  getCryptoDepositWatcherStatus,
  isActiveWatchAddress,
  normalizeOnChainAmount,
  parseAlchemyBlockNumber,
  parseAlchemyTransfers,
  parseBtcAddressTransactions,
  parseBtcTipHeight,
  runCryptoDepositWatchCycle,
  selectDueWatchAddresses,
  watchAddressKey,
  type FetchLike,
  type WatchAddress,
} from "./cryptoDepositsWatcher";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const BTC_ADDRESS = "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4";
const EVM_ADDRESS = "0x1111111111111111111111111111111111111111";
const BTC_TX = "a".repeat(64);
const ETH_TX = `0x${"b".repeat(64)}`;
const USDT_TX = `0x${"c".repeat(64)}`;
const WBTC_TX = `0x${"d".repeat(64)}`;

function basePolicy() {
  return { activeIntervalSeconds: 60, quietIntervalSeconds: 900, quietAfterHours: 24 };
}

function makeChainSetting(chain: CryptoDepositChain, enabled: boolean): CryptoDepositChainSetting {
  const meta = CRYPTO_DEPOSIT_CHAIN_META[chain];
  return {
    chain,
    label: meta.label,
    networkLabel: meta.networkLabel,
    assetType: meta.assetType,
    walletCode: meta.walletCode,
    decimals: meta.decimals,
    enabled,
    minimumMinor: meta.defaultMinimumMinor,
    confirmations: meta.defaultConfirmations,
    addressHint: meta.addressHint,
    explorerTransactionBase: meta.explorerTransactionBase,
    tokenContract: chain === "USDT" ? DEFAULT_USDT_CONTRACT : undefined,
  };
}

function makeSettings(enabled: Partial<Record<CryptoDepositChain, boolean>>): CryptoDepositSettings {
  return {
    chains: CRYPTO_DEPOSIT_CHAINS.map((chain) => makeChainSetting(chain, enabled[chain] === true)),
    usdtContract: DEFAULT_USDT_CONTRACT,
    watchPolicy: basePolicy(),
  };
}

function makeDeposit(over: Partial<CryptoDepositRow> & { id: number; chain: CryptoDepositChain; amountMinor: number }): CryptoDepositRow {
  return {
    userId: 7,
    address: "addr",
    txHash: "x",
    logIndex: 0,
    confirmations: 0,
    requiredConfirmations: 3,
    blockNumber: null,
    fromAddress: null,
    tokenContract: null,
    status: "detected",
    detectedAt: null,
    confirmedAt: null,
    creditedAt: null,
    creditedBy: null,
    creditedLedgerId: null,
    creditedUsdMinor: null,
    dismissedAt: null,
    note: null,
    createdAt: null,
    updatedAt: null,
    ...over,
  };
}

function jsonResponse(payload: unknown): { ok: boolean; status: number; json: () => Promise<unknown> } {
  return { ok: true, status: 200, json: async () => payload };
}

function makeWatchAddress(over: Partial<WatchAddress> & { chain: CryptoDepositChain; address: string }): WatchAddress {
  return { userId: 7, derivationIndex: 0, createdAtMs: 0, lastActivityMs: null, ...over };
}

const ORIGINAL_DISABLED = process.env[CRYPTO_DEPOSIT_WATCH_DISABLED_ENV];
afterEach(() => {
  if (ORIGINAL_DISABLED === undefined) delete process.env[CRYPTO_DEPOSIT_WATCH_DISABLED_ENV];
  else process.env[CRYPTO_DEPOSIT_WATCH_DISABLED_ENV] = ORIGINAL_DISABLED;
});

// ---------------------------------------------------------------------------
// Amount conversion
// ---------------------------------------------------------------------------

describe("normalizeOnChainAmount", () => {
  it("keeps BTC and USDT at their on-chain scale", () => {
    expect(normalizeOnChainAmount(10_000n, "BTC")).toBe(10_000);
    expect(normalizeOnChainAmount(1_000_000n, "USDT")).toBe(1_000_000);
  });

  it("downscales ETH wei (18) to the platform wallet scale (8)", () => {
    // 0.001 ETH = 1e15 wei → 100_000 at scale 8.
    expect(normalizeOnChainAmount(1_000_000_000_000_000n, "ETH")).toBe(100_000);
    expect(CRYPTO_DEPOSIT_CHAIN_META.ETH.decimals).toBe(8);
  });

  it("fails closed for zero, sub-unit and oversized values", () => {
    expect(() => normalizeOnChainAmount(0n, "BTC")).toThrow();
    expect(() => normalizeOnChainAmount(-5n, "BTC")).toThrow();
    // Sub-unit ETH wei collapses to zero at scale 8 and must be rejected.
    expect(() => normalizeOnChainAmount(5n, "ETH")).toThrow();
    expect(() => normalizeOnChainAmount(BigInt(Number.MAX_SAFE_INTEGER) * 10n, "BTC")).toThrow();
  });
});

// ---------------------------------------------------------------------------
// BTC parser
// ---------------------------------------------------------------------------

describe("BTC parser", () => {
  it("reads the tip height as a plain integer", () => {
    expect(parseBtcTipHeight("800000")).toBe(800000);
    expect(() => parseBtcTipHeight("not-a-height")).toThrow();
  });

  it("records only outputs paying the watched address and computes confirmations", () => {
    const payload = [
      {
        txid: BTC_TX,
        status: { confirmed: true, block_height: 799_998 },
        vin: [{ prevout: { scriptpubkey_address: "bc1qsource" } }],
        vout: [
          { scriptpubkey_address: "bc1qother", value: 999 },
          { scriptpubkey_address: BTC_ADDRESS, value: 5000 },
        ],
      },
      { txid: "e".repeat(64), status: { confirmed: true, block_height: 700_000 }, vin: [], vout: [{ scriptpubkey_address: "bc1qother", value: 1000 }] },
      { txid: "short", status: { confirmed: false }, vin: [], vout: [{ scriptpubkey_address: BTC_ADDRESS, value: 1 }] },
    ];
    const payments = parseBtcAddressTransactions(payload, { address: BTC_ADDRESS, tipHeight: 800_000 });
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ chain: "BTC", txHash: BTC_TX, amountMinor: 5000, logIndex: 0, confirmations: 3, blockNumber: 799_998, tokenContract: null });
  });

  it("marks an unconfirmed payment as zero-confirmation with no block number", () => {
    const payload = [{ txid: BTC_TX, status: { confirmed: false }, vin: [], vout: [{ scriptpubkey_address: BTC_ADDRESS, value: 2500 }] }];
    const payments = parseBtcAddressTransactions(payload, { address: BTC_ADDRESS, tipHeight: 800_000 });
    expect(payments[0]).toMatchObject({ confirmations: 0, blockNumber: null });
  });
});

// ---------------------------------------------------------------------------
// Alchemy parser
// ---------------------------------------------------------------------------

describe("Alchemy parser", () => {
  it("reads an EVM block number from a hex result", () => {
    expect(parseAlchemyBlockNumber({ result: "0x100000" })).toBe(1_048_576);
    expect(() => parseAlchemyBlockNumber({ result: "0xzz" })).toThrow();
  });

  it("accepts a native ETH transfer to the watched address and ignores others", () => {
    const transfers = [
      { hash: ETH_TX, to: EVM_ADDRESS, from: "0x9999999999999999999999999999999999999999", blockNum: "0xfffff", rawContract: { value: "0x38d7ea4c68000" } },
      { hash: WBTC_TX, to: "0x2222222222222222222222222222222222222222", from: "0x9999999999999999999999999999999999999999", blockNum: "0xfffff", rawContract: { value: "0x1" } },
    ];
    const payments = parseAlchemyTransfers({ result: { transfers } }, { chain: "ETH", address: EVM_ADDRESS, usdtContract: null, tipBlock: 1_048_576 });
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ chain: "ETH", txHash: ETH_TX, amountMinor: 100_000, confirmations: 2, blockNumber: 1_048_575 });
  });

  it("accepts only the configured USDT contract for the token chain", () => {
    const transfers = [
      { hash: USDT_TX, to: EVM_ADDRESS, from: "0x9999999999999999999999999999999999999999", blockNum: "0xfffff", rawContract: { value: "0xf4240", address: DEFAULT_USDT_CONTRACT } },
      { hash: WBTC_TX, to: EVM_ADDRESS, from: "0x9999999999999999999999999999999999999999", blockNum: "0xfffff", rawContract: { value: "0xf4240", address: "0x2222222222222222222222222222222222222222" } },
    ];
    const payments = parseAlchemyTransfers({ result: { transfers } }, { chain: "USDT", address: EVM_ADDRESS, usdtContract: DEFAULT_USDT_CONTRACT, tipBlock: 1_048_576 });
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({ chain: "USDT", txHash: USDT_TX, amountMinor: 1_000_000, tokenContract: DEFAULT_USDT_CONTRACT });
  });
});

// ---------------------------------------------------------------------------
// Tiered scheduling
// ---------------------------------------------------------------------------

describe("selectDueWatchAddresses", () => {
  const now = 1_000_000_000_000;

  it("treats a recently created or recently paid address as active", () => {
    expect(isActiveWatchAddress(makeWatchAddress({ chain: "BTC", address: "a", createdAtMs: now - 3_600_000 }), 24, now)).toBe(true);
    const quiet = makeWatchAddress({ chain: "BTC", address: "b", createdAtMs: now - 48 * 3_600_000 });
    expect(isActiveWatchAddress(quiet, 24, now)).toBe(false);
    expect(isActiveWatchAddress({ ...quiet, lastActivityMs: now - 1_000 }, 24, now)).toBe(true);
  });

  it("prioritises the most recently active address and respects the per-cycle cap", () => {
    const active = makeWatchAddress({ chain: "BTC", address: "active", createdAtMs: now });
    const older = makeWatchAddress({ chain: "BTC", address: "older", createdAtMs: now - 48 * 3_600_000 });
    const schedule = selectDueWatchAddresses([older, active], { nowMs: now, policy: basePolicy(), lastPolledAtMs: new Map(), maxPerCycle: 1 });
    expect(schedule.dueCount).toBe(2);
    expect(schedule.deferredCount).toBe(1);
    expect(schedule.selected).toHaveLength(1);
    expect(schedule.selected[0].address).toBe("active");
  });

  it("throttles active addresses far more often than quiet ones", () => {
    const active = makeWatchAddress({ chain: "BTC", address: "active", createdAtMs: now });
    const quiet = makeWatchAddress({ chain: "BTC", address: "quiet", createdAtMs: now - 48 * 3_600_000 });
    const lastPolledAtMs = new Map([[watchAddressKey("BTC", "active"), now]]);
    // 30s later: the active address is still inside its 60s window; the quiet one is due.
    const schedule = selectDueWatchAddresses([active, quiet], { nowMs: now + 30_000, policy: basePolicy(), lastPolledAtMs, maxPerCycle: 10 });
    expect(schedule.selected.map((entry) => entry.address)).toEqual(["quiet"]);
  });
});

// ---------------------------------------------------------------------------
// The cycle — idempotence, fail-closed and confirmation routing
// ---------------------------------------------------------------------------

function makeBtcLibrary() {
  const seen = new Set<string>();
  const deposits: CryptoDepositRow[] = [];
  const notified: number[] = [];
  const confirmationCalls: Array<{ chain: CryptoDepositChain; updates: Array<{ txHash: string; logIndex: number }> }> = [];
  return {
    seen,
    deposits,
    notified,
    confirmationCalls,
    record: async (input: RecordCryptoDepositInput) => {
      const chain = input.chain as CryptoDepositChain;
      const logIndex = input.logIndex ?? 0;
      const key = `${chain}|${input.txHash}|${logIndex}`;
      if (seen.has(key)) {
        const existing = deposits.find((entry) => entry.chain === chain && entry.txHash === input.txHash && entry.logIndex === logIndex)!;
        return { deposit: existing, created: false };
      }
      seen.add(key);
      const deposit = makeDeposit({ id: deposits.length + 1, chain, amountMinor: input.amountMinor, txHash: input.txHash, logIndex, blockNumber: input.blockNumber ?? null, confirmations: input.confirmations ?? 0, address: "addr" });
      deposits.push(deposit);
      return { deposit, created: true };
    },
    notify: async (deposit: CryptoDepositRow) => {
      notified.push(deposit.id);
    },
    applyConfirmations: async (chain: CryptoDepositChain, updates: CryptoDepositConfirmationUpdate[]) => {
      confirmationCalls.push({ chain, updates: updates.map((update) => ({ txHash: update.txHash, logIndex: update.logIndex })) });
      return 0;
    },
  };
}

function btcFetch(tip: string, txs: unknown): FetchLike {
  return async (url) => {
    if (url.endsWith("/api/blocks/tip/height")) return { ok: true, status: 200, json: async () => tip, text: async () => tip };
    if (url.includes("/api/address/")) return jsonResponse(txs);
    throw new Error(`unexpected BTC request ${url}`);
  };
}

describe("runCryptoDepositWatchCycle", () => {
  const now = 1_000_000_000_000;

  it("detects a payment once, notifies the admin and stops (never credits)", async () => {
    const lib = makeBtcLibrary();
    const txs = [{ txid: BTC_TX, status: { confirmed: true, block_height: 799_998 }, vin: [], vout: [{ scriptpubkey_address: BTC_ADDRESS, value: 5000 }] }];
    const deps = {
      now: () => now,
      btcBase: "https://mempool.space",
      alchemyUrl: null,
      maxPerCycle: 10,
      lastPolledAtMs: new Map<string, number>(),
      loadSettings: async () => makeSettings({ BTC: true }),
      loadWatchAddresses: async () => [makeWatchAddress({ chain: "BTC", address: BTC_ADDRESS, createdAtMs: now })],
      fetchImpl: btcFetch("800000", txs),
      record: lib.record,
      notify: lib.notify,
      applyConfirmations: lib.applyConfirmations,
    };
    const summary = await runCryptoDepositWatchCycle(deps);
    expect(summary.detected).toBe(1);
    expect(summary.polled).toBe(1);
    expect(summary.providerErrors).toEqual([]);
    expect(lib.notified).toEqual([1]);
    // No credit path exists in the summary at all.
    expect(Object.keys(summary)).not.toContain("credited");
    expect(lib.confirmationCalls.map((call) => call.chain)).toEqual(["BTC"]);
  });

  it("never double-records or re-notifies on a replay/restart of the same cycle", async () => {
    const lib = makeBtcLibrary();
    const txs = [{ txid: BTC_TX, status: { confirmed: true, block_height: 799_998 }, vin: [], vout: [{ scriptpubkey_address: BTC_ADDRESS, value: 5000 }] }];
    const deps = {
      now: () => now,
      btcBase: "https://mempool.space",
      alchemyUrl: null,
      maxPerCycle: 10,
      lastPolledAtMs: new Map<string, number>(),
      loadSettings: async () => makeSettings({ BTC: true }),
      loadWatchAddresses: async () => [makeWatchAddress({ chain: "BTC", address: BTC_ADDRESS, createdAtMs: now })],
      fetchImpl: btcFetch("800000", txs),
      record: lib.record,
      notify: lib.notify,
      applyConfirmations: lib.applyConfirmations,
    };
    const first = await runCryptoDepositWatchCycle(deps);
    const second = await runCryptoDepositWatchCycle(deps);
    expect(first.detected).toBe(1);
    expect(second.detected).toBe(0);
    expect(lib.deposits).toHaveLength(1);
    expect(lib.notified).toEqual([1]);
  });

  it("fails closed when the provider errors — nothing is recorded", async () => {
    const lib = makeBtcLibrary();
    const failingFetch: FetchLike = async () => ({ ok: false, status: 503, json: async () => ({}), text: async () => "" });
    const summary = await runCryptoDepositWatchCycle({
      now: () => now,
      btcBase: "https://mempool.space",
      alchemyUrl: null,
      lastPolledAtMs: new Map<string, number>(),
      loadSettings: async () => makeSettings({ BTC: true }),
      loadWatchAddresses: async () => [makeWatchAddress({ chain: "BTC", address: BTC_ADDRESS, createdAtMs: now })],
      fetchImpl: failingFetch,
      record: lib.record,
      notify: lib.notify,
      applyConfirmations: lib.applyConfirmations,
    });
    expect(summary.detected).toBe(0);
    expect(summary.polled).toBe(0);
    expect(summary.providerErrors.length).toBeGreaterThan(0);
    expect(lib.deposits).toHaveLength(0);
    expect(lib.notified).toEqual([]);
  });

  it("groups confirmation updates by chain (ETH native vs restricted USDT)", async () => {
    const lib = makeBtcLibrary();
    const tip = "0x100000";
    const evmFetch: FetchLike = async (_url, init) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      if (body.method === "eth_blockNumber") return jsonResponse({ result: tip });
      if (body.method === "alchemy_getAssetTransfers") {
        const category = body.params?.[0]?.category?.[0];
        if (category === "external") {
          return jsonResponse({ result: { transfers: [{ hash: ETH_TX, to: EVM_ADDRESS, from: "0x9999999999999999999999999999999999999999", blockNum: "0xfffff", rawContract: { value: "0x38d7ea4c68000" } }] } });
        }
        return jsonResponse({ result: { transfers: [{ hash: USDT_TX, to: EVM_ADDRESS, from: "0x9999999999999999999999999999999999999999", blockNum: "0xfffff", rawContract: { value: "0xf4240", address: DEFAULT_USDT_CONTRACT } }] } });
      }
      throw new Error("unexpected EVM method");
    };
    const summary = await runCryptoDepositWatchCycle({
      now: () => now,
      btcBase: null,
      alchemyUrl: "https://alchemy.example/v2/key",
      maxPerCycle: 10,
      lastPolledAtMs: new Map<string, number>(),
      loadSettings: async () => makeSettings({ ETH: true, USDT: true }),
      loadWatchAddresses: async () => [
        makeWatchAddress({ chain: "ETH", address: EVM_ADDRESS, createdAtMs: now }),
        makeWatchAddress({ chain: "USDT", address: EVM_ADDRESS, createdAtMs: now }),
      ],
      fetchImpl: evmFetch,
      record: lib.record,
      notify: lib.notify,
      applyConfirmations: lib.applyConfirmations,
    });
    expect(summary.detected).toBe(2);
    const chains = lib.confirmationCalls.map((call) => call.chain).sort();
    expect(chains).toEqual(["ETH", "USDT"]);
    const ethCall = lib.confirmationCalls.find((call) => call.chain === "ETH")!;
    const usdtCall = lib.confirmationCalls.find((call) => call.chain === "USDT")!;
    expect(ethCall.updates.map((update) => update.txHash)).toEqual([ETH_TX]);
    expect(usdtCall.updates.map((update) => update.txHash)).toEqual([USDT_TX]);
  });

  it("does nothing when the watcher is disabled by environment", async () => {
    process.env[CRYPTO_DEPOSIT_WATCH_DISABLED_ENV] = "1";
    const summary = await runCryptoDepositWatchCycle({
      now: () => now,
      loadSettings: async () => makeSettings({ BTC: true }),
      loadWatchAddresses: async () => [makeWatchAddress({ chain: "BTC", address: BTC_ADDRESS, createdAtMs: now })],
      record: async () => {
        throw new Error("record must not run while disabled");
      },
      notify: async () => {
        throw new Error("notify must not run while disabled");
      },
      applyConfirmations: async () => {
        throw new Error("applyConfirmations must not run while disabled");
      },
    });
    expect(summary.polled).toBe(0);
    expect(summary.detected).toBe(0);
    expect(summary.skipped.every((entry) => entry.reason === "The watcher is disabled.")).toBe(true);
  });
});

describe("getCryptoDepositWatcherStatus", () => {
  it("reports configuration, the per-cycle budget and the last cycle", async () => {
    const status = await getCryptoDepositWatcherStatus();
    expect(status).toMatchObject({ enabled: true, btcConfigured: true, btcHost: "mempool.space" });
    expect(status.maxPerCycle).toBeGreaterThan(0);
    expect(status).toHaveProperty("evmConfigured");
    expect(status).toHaveProperty("lastCycle");
    expect(status).toHaveProperty("health");
    expect(status).toHaveProperty("stalledPendingCount");
  });

  it("reports the watcher as disabled and unconfigured when switched off", async () => {
    process.env[CRYPTO_DEPOSIT_WATCH_DISABLED_ENV] = "true";
    const status = await getCryptoDepositWatcherStatus();
    expect(status.enabled).toBe(false);
    expect(status.btcConfigured).toBe(false);
    expect(status.evmConfigured).toBe(false);
    expect(status.health.state).toBe("disabled");
  });
});

// ---------------------------------------------------------------------------
// Load budget — the poll schedule must stay bounded on a very large fleet
// ---------------------------------------------------------------------------

describe("crypto deposit watcher load budget", () => {
  const now = 1_000_000_000_000;

  it("selects a bounded, prioritised batch from 12,000 addresses", () => {
    const addresses = Array.from({ length: 12_000 }, (_, i) =>
      makeWatchAddress({ chain: i % 2 === 0 ? "BTC" : "ETH", address: `addr-${i}`, createdAtMs: now - i * 1_000 }),
    );
    const started = Date.now();
    const schedule = selectDueWatchAddresses(addresses, { nowMs: now, policy: basePolicy(), lastPolledAtMs: new Map(), maxPerCycle: 200 });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(schedule.dueCount).toBe(12_000);
    expect(schedule.selected).toHaveLength(200);
    expect(schedule.deferredCount).toBe(11_800);
  });

  it("polls only the per-cycle budget even when 10,000 addresses are tracked", async () => {
    const addresses = Array.from({ length: 10_000 }, (_, i) =>
      makeWatchAddress({ chain: "BTC", address: `bc1q${i}`, createdAtMs: now }),
    );
    const lib = makeBtcLibrary();
    let fetches = 0;
    const fetchImpl: FetchLike = async (url) => {
      fetches += 1;
      if (url.endsWith("/api/blocks/tip/height")) return { ok: true, status: 200, json: async () => "800000", text: async () => "800000" };
      if (url.includes("/api/address/")) return jsonResponse([]);
      throw new Error(`unexpected BTC request ${url}`);
    };
    const summary = await runCryptoDepositWatchCycle({
      now: () => now,
      btcBase: "https://mempool.space",
      alchemyUrl: null,
      maxPerCycle: 200,
      lastPolledAtMs: new Map<string, number>(),
      loadSettings: async () => makeSettings({ BTC: true }),
      loadWatchAddresses: async () => addresses,
      fetchImpl,
      record: lib.record,
      notify: lib.notify,
      applyConfirmations: lib.applyConfirmations,
    });
    expect(summary.addressCount).toBe(10_000);
    expect(summary.polled).toBe(200);
    expect(summary.deferred).toBe(9_800);
    // One tip request plus exactly the polled addresses — the budget is respected.
    expect(fetches).toBe(201);
  });
});

// ---------------------------------------------------------------------------
// Contract: the watcher is wired into the worker system and holds no spend path
// ---------------------------------------------------------------------------

describe("crypto deposit watcher contract", () => {
  const watcherSrc = readFileSync(new URL("./cryptoDepositsWatcher.ts", import.meta.url), "utf8");
  const workerHealth = readFileSync(new URL("./_core/workerHealth.ts", import.meta.url), "utf8");
  const indexSrc = readFileSync(new URL("./_core/index.ts", import.meta.url), "utf8");
  const routersSrc = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");

  it("holds no key material and exposes no sweep/send path", () => {
    expect(watcherSrc).not.toMatch(/\b(privateKey|mnemonic|seedPhrase|xprv)\b/);
    expect(watcherSrc).not.toContain("sendTransaction");
    expect(watcherSrc).not.toContain("broadcast");
    // The watcher records and notifies; it never credits.
    expect(watcherSrc).not.toContain("adjustCustomerBalance");
    expect(watcherSrc).not.toContain("creditCryptoDeposit");
  });

  it("is registered as a monitored worker and booted on start", () => {
    expect(workerHealth).toContain('"crypto-deposit-watcher"');
    expect(indexSrc).toContain('runMonitoredWorkerCycle(\n        "crypto-deposit-watcher"');
    expect(indexSrc).toContain("runCryptoDepositWatchCycle");
  });

  it("exposes the watcher status only through the administrator router", () => {
    expect(routersSrc).toContain("cryptoDepositWatcherStatus: adminProcedure.query(() => getCryptoDepositWatcherStatus())");
    expect(routersSrc).not.toContain("cryptoDepositWatcherStatus: protectedProcedure");
  });
});
