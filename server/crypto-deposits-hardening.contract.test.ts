// Stage 7 security-hardening contract tests.
//
// These tests pin the protections that are easy to regress: on-chain amount caps,
// reorg handling, watcher health, the seed-free guarantee (a source/schema scan)
// and the rule that provider credentials never leave the server.

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_WATCHER_HEALTH_THRESHOLDS,
  CRYPTO_DEPOSIT_MAX_SINGLE_DEPOSIT_MINOR,
  assessCryptoDepositWatcherHealth,
  assertWithinCryptoDepositCap,
  computeConfirmationTransition,
  findSecretMaterial,
  isWithinCryptoDepositCap,
  redactProviderError,
} from "./cryptoDepositsSecurity";

const read = (relative: string) => readFileSync(new URL(relative, import.meta.url), "utf8");

function functionBody(source: string, signature: string): string {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error(`Could not find ${signature}`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`Unbalanced braces after ${signature}`);
}

describe("on-chain amount caps", () => {
  it("accepts realistic amounts and rejects non-positive or absurd values", () => {
    expect(isWithinCryptoDepositCap("BTC", 150_000_000)).toBe(true); // 1.5 BTC
    expect(assertWithinCryptoDepositCap("ETH", 500_000_000)).toBeUndefined();
    expect(() => assertWithinCryptoDepositCap("BTC", 0)).toThrow(/positive integer/);
    expect(() => assertWithinCryptoDepositCap("USDT", -5)).toThrow(/positive integer/);
    expect(() => assertWithinCryptoDepositCap("BTC", CRYPTO_DEPOSIT_MAX_SINGLE_DEPOSIT_MINOR.BTC + 1)).toThrow(/safety cap/);
    expect(isWithinCryptoDepositCap("ETH", Number.NaN)).toBe(false);
  });
});

describe("reorg handling (confirmations may drop)", () => {
  it("confirms when the required count is reached", () => {
    const t = computeConfirmationTransition({ status: "detected", confirmations: 1, requiredConfirmations: 3 }, 3);
    expect(t).toEqual({ confirmations: 3, status: "confirmed", reverted: false });
  });

  it("reverts a confirmed row when it loses confirmations", () => {
    const t = computeConfirmationTransition({ status: "confirmed", confirmations: 6, requiredConfirmations: 3 }, 1);
    expect(t).toEqual({ confirmations: 1, status: "detected", reverted: true });
  });

  it("treats the reported count as authoritative (can decrease)", () => {
    const t = computeConfirmationTransition({ status: "detected", confirmations: 5, requiredConfirmations: 3 }, 0);
    expect(t.confirmations).toBe(0);
    expect(t.status).toBe("detected");
  });
});

describe("watcher health", () => {
  const base = { providerErrors: [] as string[], stalledPendingCount: 0, nowMs: 1_000_000_000, disabled: false };

  it("reports disabled, ok, degraded and down states", () => {
    expect(assessCryptoDepositWatcherHealth({ ...base, disabled: true, lastCycleAtMs: null }).state).toBe("disabled");
    expect(assessCryptoDepositWatcherHealth({ ...base, lastCycleAtMs: base.nowMs - 1_000 }).state).toBe("ok");
    expect(assessCryptoDepositWatcherHealth({ ...base, lastCycleAtMs: null }).state).toBe("down");
    expect(
      assessCryptoDepositWatcherHealth({ ...base, lastCycleAtMs: base.nowMs - 1_000, providerErrors: ["boom"] }).state,
    ).toBe("degraded");
    // Lag beyond 3x the threshold is effectively down.
    const staleMs = (DEFAULT_WATCHER_HEALTH_THRESHOLDS.lagSeconds * 3 + 1) * 1000;
    expect(assessCryptoDepositWatcherHealth({ ...base, lastCycleAtMs: base.nowMs - staleMs }).state).toBe("down");
    expect(
      assessCryptoDepositWatcherHealth({ ...base, lastCycleAtMs: base.nowMs - 1_000, stalledPendingCount: 2 }).alerts,
    ).toContainEqual(expect.stringContaining("pending"));
  });
});

describe("secret scanner", () => {
  it("flags seed and private-key shapes, and passes clean text", () => {
    expect(findSecretMaterial('const k = "xprv9s21ZrQH143K3QTDL4LXw2F7HEK3wJUD2nW2nRk4stbPy6cq3jPPqjiChkVvvNKmPGJxWUtg6LnF5kejMRNNU3TGtRBeJgk33yuGBxrMPHi";').length).toBeGreaterThan(0);
    expect(findSecretMaterial("legal winner thank year wave sausage worth useful legal winner thank yellow").length).toBeGreaterThan(0);
    expect(findSecretMaterial('const privateKey = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";').length).toBeGreaterThan(0);
    expect(findSecretMaterial('const seedPhrase = "correct horse battery staple extra words here";').length).toBeGreaterThan(0);
    expect(findSecretMaterial("function add(a, b) { return a + b; } // simple helper")).toEqual([]);
  });
});

describe("seed-free guarantee (source + schema scan)", () => {
  it("finds no seed/key material in the crypto deposit source or the clients", () => {
    const files = [
      "./cryptoDeposits.ts",
      "./cryptoDepositsWatcher.ts",
      "./cryptoDepositsWatchOnly.ts",
      "./cryptoDepositsSecurity.ts",
      "../client/src/components/CryptoDeposits.tsx",
      "../client/src/components/AdminCryptoDeposits.tsx",
    ];
    for (const file of files) {
      expect(findSecretMaterial(read(file)), `${file} must not contain seed/key material`).toEqual([]);
    }
  });

  it("stores no seed, mnemonic or private-key column in the crypto deposit tables", () => {
    const sql = read("../drizzle/0142_crypto_deposits.sql");
    const columnLines = sql.split("\n").filter((line) => /^\s*`[a-zA-Z0-9_]+`\s+[a-zA-Z]/.test(line));
    expect(columnLines.length).toBeGreaterThan(10);
    for (const line of columnLines) {
      const name = line.match(/`([a-zA-Z0-9_]+)`/)?.[1] ?? "";
      expect(name, `column ${name} must not hold key material`).not.toMatch(/seed|mnemonic|priv|xprv/i);
    }
  });
});

describe("provider credentials stay server-side", () => {
  it("never references a provider URL, key or process.env from the client", () => {
    const clients = [
      "../client/src/components/CryptoDeposits.tsx",
      "../client/src/components/AdminCryptoDeposits.tsx",
    ];
    for (const file of clients) {
      const text = read(file);
      expect(text).not.toMatch(/process\.env/);
      expect(text).not.toMatch(/CRYPTO_DEPOSIT_ALCHEMY_URL|CRYPTO_DEPOSIT_BTC_API|SWEEPER_ALCHEMY_URL|SWEEPER_BTC_API/);
      expect(text).not.toMatch(/\balchemy\b/i);
    }
  });

  it("redacts a provider URL (and any embedded key) out of error strings", () => {
    const raw = "EVM tip: request to https://eth-mainnet.g.alchemy.com/v2/abc123SECRETkey failed";
    const redacted = redactProviderError(raw);
    expect(redacted).toContain("https://eth-mainnet.g.alchemy.com");
    expect(redacted).not.toContain("abc123SECRETkey");
    expect(redactProviderError("plain failure")).toBe("plain failure");
  });

  it("reduces provider endpoints to a host / boolean in the admin status", () => {
    const source = read("./cryptoDepositsWatcher.ts");
    const body = functionBody(source, "export async function getCryptoDepositWatcherStatus");
    expect(body).toContain("Boolean(resolveAlchemyUrl())");
    // The raw URL (which can embed an API key) is never returned.
    expect(body).not.toMatch(/alchemyUrl\s*:/);
    expect(body).toContain("btcHost");
  });
});

describe("append-only audit + idempotency", () => {
  const source = () => read("./cryptoDeposits.ts");

  it("never updates or deletes audit rows", () => {
    const text = source();
    expect(text).toMatch(/INSERT INTO crypto_deposit_audit_events/);
    expect(text).not.toMatch(/UPDATE\s+crypto_deposit_audit_events/i);
    expect(text).not.toMatch(/DELETE\s+FROM\s+crypto_deposit_audit_events/i);
  });

  it("keeps the idempotency keys for addresses and detection", () => {
    const text = source();
    expect(text).toContain("crypto_deposit_addresses_user_chain");
    expect(text).toContain("crypto_deposits_chain_tx_log");
    expect(text).toContain("crypto-deposit:");
  });
});
