import { describe, expect, it } from "vitest";
import {
  CRYPTO_DEPOSIT_CHAINS,
  CRYPTO_DEPOSIT_CHAIN_META,
  CRYPTO_DEPOSIT_EVENT_LABELS,
  CRYPTO_DEPOSIT_STATUSES,
  DEFAULT_USDT_CONTRACT,
  cryptoDepositExplorerUrl,
  cryptoDepositsToCsv,
  formatChainAmount,
  getCryptoDepositChainMeta,
  isCryptoDepositChain,
  isCryptoDepositStatus,
  isValidCryptoAddress,
  isValidCryptoTxHash,
  normalizeCryptoDepositChain,
  parseChainAmount,
} from "@shared/crypto-deposits";

describe("crypto deposit chain catalogue", () => {
  it("covers exactly BTC, ETH and USDT with unique, internally-consistent metadata", () => {
    expect([...CRYPTO_DEPOSIT_CHAINS]).toEqual(["BTC", "ETH", "USDT"]);
    const walletCodes = CRYPTO_DEPOSIT_CHAINS.map((chain) => CRYPTO_DEPOSIT_CHAIN_META[chain].walletCode);
    expect(new Set(walletCodes).size).toBe(walletCodes.length);
    for (const chain of CRYPTO_DEPOSIT_CHAINS) {
      const meta = getCryptoDepositChainMeta(chain);
      expect(meta.chain).toBe(chain);
      expect(meta.defaultConfirmations).toBeGreaterThan(0);
      expect(meta.defaultMinimumMinor).toBeGreaterThan(0);
      expect(Number.isSafeInteger(meta.defaultMinimumMinor)).toBe(true);
      expect(meta.decimals).toBeGreaterThanOrEqual(6);
      expect(meta.explorerTransactionBase.startsWith("https://")).toBe(true);
    }
  });

  it("accepts only the real USDT contract for the token chain and none for native coins", () => {
    expect(getCryptoDepositChainMeta("USDT").tokenContract).toBe(DEFAULT_USDT_CONTRACT);
    expect(DEFAULT_USDT_CONTRACT).toBe("0xdAC17F958D2ee523a2206206994597C13D831ec7");
    expect(getCryptoDepositChainMeta("BTC").tokenContract).toBeUndefined();
    expect(getCryptoDepositChainMeta("ETH").tokenContract).toBeUndefined();
    expect(getCryptoDepositChainMeta("USDT").assetType).toBe("token");
  });

  it("guards and normalizes the chain code", () => {
    expect(isCryptoDepositChain("btc")).toBe(true);
    expect(isCryptoDepositChain("doge")).toBe(false);
    expect(normalizeCryptoDepositChain(" usdt ")).toBe("USDT");
    expect(() => normalizeCryptoDepositChain("XRP")).toThrow();
  });
});

describe("crypto deposit validators", () => {
  it("validates addresses per chain", () => {
    expect(isValidCryptoAddress("BTC", "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq")).toBe(true);
    expect(isValidCryptoAddress("BTC", "1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2")).toBe(true);
    expect(isValidCryptoAddress("BTC", "0x0000000000000000000000000000000000000000")).toBe(false);
    expect(isValidCryptoAddress("ETH", "0x0000000000000000000000000000000000000000")).toBe(true);
    expect(isValidCryptoAddress("ETH", "not-an-address")).toBe(false);
    // USDT shares the Ethereum address format.
    expect(isValidCryptoAddress("USDT", "0xAbC0000000000000000000000000000000000000")).toBe(true);
  });

  it("validates transaction hashes per chain", () => {
    const hex64 = "a".repeat(64);
    expect(isValidCryptoTxHash("BTC", hex64)).toBe(true);
    expect(isValidCryptoTxHash("BTC", `0x${hex64}`)).toBe(false);
    expect(isValidCryptoTxHash("ETH", `0x${hex64}`)).toBe(true);
    expect(isValidCryptoTxHash("USDT", `0x${hex64.toUpperCase()}`)).toBe(true);
    expect(isValidCryptoTxHash("ETH", hex64)).toBe(false);
    expect(cryptoDepositExplorerUrl("BTC", hex64)).toBe(`https://mempool.space/tx/${hex64}`);
  });
});

describe("crypto deposit amount maths", () => {
  it("formats minor units to a decimal string without floating-point error", () => {
    expect(formatChainAmount("BTC", 10_000)).toBe("0.0001");
    expect(formatChainAmount("BTC", 100_000_000)).toBe("1");
    expect(formatChainAmount("USDT", 1_000_000)).toBe("1");
    expect(formatChainAmount("USDT", 1_234_567)).toBe("1.234567");
    expect(formatChainAmount("ETH", 1_000_000_000_000_000)).toBe("10000000");
    expect(formatChainAmount("ETH", 100_000)).toBe("0.001");
  });

  it("round-trips a display amount back to minor units and fails closed on bad input", () => {
    expect(parseChainAmount("BTC", "0.0001")).toBe(10_000);
    expect(parseChainAmount("USDT", "1.234567")).toBe(1_234_567);
    expect(parseChainAmount("BTC", "0.000000001")).toBeNull(); // too many decimals (9 > 8)
    expect(parseChainAmount("ETH", "abc")).toBeNull();
    expect(parseChainAmount("ETH", "-1")).toBeNull();
    expect(parseChainAmount("ETH", "100000000000")).toBeNull(); // 1e20 minor units exceeds a safe integer
    // Round-trip a mid-range USDT amount.
    expect(parseChainAmount("USDT", formatChainAmount("USDT", 987_654_321))).toBe(987_654_321);
    // ETH is stored at the platform wallet scale (8 decimals), so a whole-ETH
    // deposit is a safe integer of minor units.
    expect(parseChainAmount("ETH", "0.001")).toBe(100_000);
  });
});

describe("crypto deposit statuses, events and CSV", () => {
  it("exposes the detected/confirmed/credited/dismissed lifecycle and event labels", () => {
    expect([...CRYPTO_DEPOSIT_STATUSES]).toEqual(["detected", "confirmed", "credited", "dismissed"]);
    expect(isCryptoDepositStatus("credited")).toBe(true);
    expect(isCryptoDepositStatus("paid")).toBe(false);
    for (const status of CRYPTO_DEPOSIT_STATUSES) {
      expect(typeof CRYPTO_DEPOSIT_EVENT_LABELS[status]).toBe("string");
    }
  });

  it("escapes CSV cells that contain commas, quotes or newlines", () => {
    const csv = cryptoDepositsToCsv(
      [{ chain: "BTC", note: 'a,b"c', amount: "1.5" }],
      [
        { key: "chain", label: "Chain" },
        { key: "note", label: "Note" },
        { key: "amount", label: "Amount" },
      ],
    );
    expect(csv.split("\r\n")[0]).toBe("Chain,Note,Amount");
    expect(csv).toContain('"a,b""c"');
  });
});
