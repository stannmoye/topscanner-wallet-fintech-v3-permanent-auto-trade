// Stage 8 — automated evidence for the deposit service (offline, no network).
//
// These lock in the automated checks the plan requires before real money:
//   * correct address creation (deterministic, unique, chain-valid) at fleet
//     scale;
//   * the token guard — a fake USDT contract is ignored;
//   * fail-closed on an EVM provider outage (no poll, no credit, no record);
//   * no secret material ever appears in a recorded artifact (cycle summary);
//   * no double crediting — the three uniqueness/idempotency keys are present;
//   * the exact-SHA CI evidence wiring is in place (BUILD_SOURCE.json + Actions).
//
// Live-network drills (signet/testnet4 + Sepolia + tiny mainnet) cannot run in a
// sandbox; they are documented in docs/CRYPTO_DEPOSIT_WALLET_SYSTEM.md §9.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CRYPTO_DEPOSIT_CHAIN_META,
  CRYPTO_DEPOSIT_CHAINS,
  DEFAULT_USDT_CONTRACT,
  type CryptoDepositChain,
} from "@shared/crypto-deposits";
import type { CryptoDepositChainSetting, CryptoDepositRow, CryptoDepositSettings } from "./cryptoDeposits";
import { findSecretMaterial } from "./cryptoDepositsSecurity";
import {
  parseAlchemyTransfers,
  runCryptoDepositWatchCycle,
  type FetchLike,
  type WatchAddress,
} from "./cryptoDepositsWatcher";
import {
  WATCH_ONLY_DERIVATION_PATHS,
  deriveAddressFromBundle,
  parseWatchOnlyBundle,
} from "./cryptoDepositsWatchOnly";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const RECIPIENT = "0x1111111111111111111111111111111111111111";
const FAKE_USDT_CONTRACT = "0x2222222222222222222222222222222222222222";

// Canonical public test vectors (from crypto-deposit-keys.contract.test.ts).
const BTC_XPUB = "xpub6CatWdiZiodmUeTDp8LT5or8nmbKNcuyvz7WyksVFkKB4RHwCD3XyuvPEbvqAQY3rAPshWcMLoP2fMFMKHPJ4ZeZXYVUhLv1VMrjPC7PW6V";
const ETH_XPUB = "xpub6DCoCpSuQZB2jawqnGMEPS63ePKWkwWPH4TU45Q7LPXWuNd8TMtVxRrgjtEshuqpK3mdhaWHPFsBngh5GFZaM6si3yZdUsT8ddYM3PwnATt";

function canonicalBundle() {
  return parseWatchOnlyBundle(
    JSON.stringify({
      version: 1,
      network: "mainnet",
      chains: {
        BTC: { path: WATCH_ONLY_DERIVATION_PATHS.BTC, xpub: BTC_XPUB },
        ETH: { path: WATCH_ONLY_DERIVATION_PATHS.ETH, xpub: ETH_XPUB },
        USDT: { path: WATCH_ONLY_DERIVATION_PATHS.USDT, xpub: ETH_XPUB },
      },
    }),
  );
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
    watchPolicy: { activeIntervalSeconds: 60, quietIntervalSeconds: 900, quietAfterHours: 24 },
  };
}

function makeWatchAddress(chain: CryptoDepositChain, address: string): WatchAddress {
  return { userId: 7, chain, address, derivationIndex: 0, createdAtMs: 1_000_000_000_000, lastActivityMs: null };
}

// ---------------------------------------------------------------------------
// Correct address creation — deterministic, unique, chain-valid
// ---------------------------------------------------------------------------

describe("Stage 8 — correct address creation", () => {
  const N = 1_000;

  it(`derives ${N} unique, deterministic, chain-valid addresses per chain`, () => {
    const bundle = canonicalBundle();
    const btc = new Set<string>();
    const eth = new Set<string>();
    const sample = new Map<string, string>();

    for (let index = 0; index < N; index += 1) {
      const btcAddress = deriveAddressFromBundle(bundle, "BTC", index);
      const ethAddress = deriveAddressFromBundle(bundle, "ETH", index);
      expect(btcAddress).toMatch(/^bc1q[02-9ac-hj-np-z]{38}$/);
      expect(ethAddress).toMatch(/^0x[0-9a-f]{40}$/);
      btc.add(btcAddress);
      eth.add(ethAddress);
      if (index % 250 === 0) sample.set(`BTC:${index}`, btcAddress);
      if (index % 250 === 0) sample.set(`ETH:${index}`, ethAddress);
    }

    // No two customers can ever collide on an address.
    expect(btc.size).toBe(N);
    expect(eth.size).toBe(N);
    // USDT (ERC-20) shares the ETH address, so it can never collide with BTC.
    expect(deriveAddressFromBundle(bundle, "USDT", 3)).toBe(deriveAddressFromBundle(bundle, "ETH", 3));

    // Re-derivation is byte-identical (a customer's address never changes).
    for (const [key, address] of sample) {
      const [chain, index] = key.split(":");
      expect(deriveAddressFromBundle(bundle, chain as CryptoDepositChain, Number(index))).toBe(address);
    }
  }, 30_000);
});

// ---------------------------------------------------------------------------
// Token guard — a fake USDT contract is ignored
// ---------------------------------------------------------------------------

describe("Stage 8 — the USDT token guard", () => {
  const transfer = (hash: string, contract: string) => ({
    hash,
    to: RECIPIENT,
    from: "0x9999999999999999999999999999999999999999",
    blockNum: "0xfffff",
    rawContract: { value: "0xf4240", address: contract },
  });

  it("ignores any ERC-20 that is not the configured USDT contract", () => {
    const payload = {
      result: {
        transfers: [
          transfer(`0x${"a".repeat(64)}`, DEFAULT_USDT_CONTRACT),
          transfer(`0x${"b".repeat(64)}`, FAKE_USDT_CONTRACT), // a fake "USDT"
        ],
      },
    };
    const payments = parseAlchemyTransfers(payload, {
      chain: "USDT",
      address: RECIPIENT,
      usdtContract: DEFAULT_USDT_CONTRACT,
      tipBlock: 1_048_576,
    });
    expect(payments).toHaveLength(1);
    expect(payments[0].txHash).toBe(`0x${"a".repeat(64)}`);
    expect(payments[0].tokenContract).toBe(DEFAULT_USDT_CONTRACT);
  });

  it("accepts nothing when no USDT contract is configured at all", () => {
    const payload = { result: { transfers: [transfer(`0x${"a".repeat(64)}`, DEFAULT_USDT_CONTRACT)] } };
    const payments = parseAlchemyTransfers(payload, { chain: "USDT", address: RECIPIENT, usdtContract: null, tipBlock: 1_048_576 });
    expect(payments).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Fail-closed — an EVM provider outage never produces a credit
// ---------------------------------------------------------------------------

describe("Stage 8 — provider outage fails closed", () => {
  it("records and notifies nothing when the EVM provider is down", async () => {
    const down: FetchLike = async () => ({ ok: false, status: 503, json: async () => ({}), text: async () => "" });
    const summary = await runCryptoDepositWatchCycle({
      now: () => 1_000_000_000_000,
      btcBase: null,
      alchemyUrl: "https://alchemy.example/v2/secret-key",
      maxPerCycle: 10,
      lastPolledAtMs: new Map<string, number>(),
      loadSettings: async () => makeSettings({ ETH: true, USDT: true }),
      loadWatchAddresses: async () => [makeWatchAddress("ETH", RECIPIENT), makeWatchAddress("USDT", RECIPIENT)],
      fetchImpl: down,
      record: async () => {
        throw new Error("record must not run during a provider outage");
      },
      notify: async () => {
        throw new Error("notify must not run during a provider outage");
      },
      applyConfirmations: async () => {
        throw new Error("applyConfirmations must not run during a provider outage");
      },
    });
    expect(summary.detected).toBe(0);
    expect(summary.polled).toBe(0);
    expect(summary.providerErrors.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// No secret material in any recorded artifact
// ---------------------------------------------------------------------------

describe("Stage 8 — no secret material reaches a recorded artifact", () => {
  it("a watcher cycle summary contains no seed, xprv or mnemonic", async () => {
    const btcAddress = deriveAddressFromBundle(canonicalBundle(), "BTC", 0);
    const txs = [
      {
        txid: "a".repeat(64),
        status: { confirmed: true, block_height: 800_000 },
        vin: [],
        vout: [{ scriptpubkey_address: btcAddress, value: 5_000 }],
      },
    ];
    const fetchImpl: FetchLike = async (url) => {
      if (url.endsWith("/api/blocks/tip/height")) return { ok: true, status: 200, json: async () => "800001", text: async () => "800001" };
      return { ok: true, status: 200, json: async () => txs };
    };
    const summary = await runCryptoDepositWatchCycle({
      now: () => 1_000_000_000_000,
      btcBase: "https://mempool.space",
      alchemyUrl: null,
      maxPerCycle: 10,
      lastPolledAtMs: new Map<string, number>(),
      loadSettings: async () => makeSettings({ BTC: true }),
      loadWatchAddresses: async () => [makeWatchAddress("BTC", btcAddress)],
      fetchImpl,
      record: async () => ({ deposit: {} as CryptoDepositRow, created: false }),
      notify: async () => {},
      applyConfirmations: async () => 0,
    });
    const serialized = JSON.stringify(summary);
    expect(findSecretMaterial(serialized)).toEqual([]);
    // Prove the scanner would catch a real leak (guards the guard).
    expect(findSecretMaterial(`${serialized} ${"abandon ".repeat(12)}about`)).not.toEqual([]);
    expect(serialized).not.toMatch(/abandon abandon/);
  });
});

// ---------------------------------------------------------------------------
// No double crediting — the three guard keys are present and wired
// ---------------------------------------------------------------------------

describe("Stage 8 — no double crediting", () => {
  const migration = readFileSync(new URL("../drizzle/0142_crypto_deposits.sql", import.meta.url), "utf8");
  const server = readFileSync(new URL("./cryptoDeposits.ts", import.meta.url), "utf8");

  it("keeps one address per customer/chain, one row per on-chain payment and a per-deposit credit key", () => {
    // Address creation is idempotent per customer+chain.
    expect(migration).toContain("UNIQUE KEY `crypto_deposit_addresses_user_chain` (`userId`, `chain`)");
    // Detection is idempotent per on-chain log.
    expect(migration).toContain("UNIQUE KEY `crypto_deposits_chain_tx_log` (`chain`, `txHash`, `logIndex`)");
    // Crediting is idempotent per deposit id.
    expect(server).toContain("crypto-deposit:${deposit.id}");
  });
});

// ---------------------------------------------------------------------------
// Exact-SHA CI evidence (BUILD_SOURCE.json + the Actions workflow)
// ---------------------------------------------------------------------------

describe("Stage 8 — exact-SHA evidence wiring", () => {
  it("requires the four canonical checks on the exact commit", () => {
    const build = JSON.parse(readFileSync(new URL("../BUILD_SOURCE.json", import.meta.url), "utf8"));
    expect(build.validation_policy.exact_sha_required).toBe(true);
    expect(build.validation_policy.required_checks).toEqual(["pnpm install --frozen-lockfile", "pnpm check", "pnpm test", "pnpm build"]);
    expect(build.validation_policy.evidence_location).toMatch(/GitHub Actions/i);

    const workflow = readFileSync(new URL("../.github/workflows/full-production-release.yml", import.meta.url), "utf8");
    for (const check of build.validation_policy.required_checks as string[]) {
      expect(workflow).toContain(check);
    }
  });
});
