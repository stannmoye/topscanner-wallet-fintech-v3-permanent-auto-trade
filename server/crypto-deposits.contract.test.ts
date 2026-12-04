import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const shared = readFileSync(new URL("../shared/crypto-deposits.ts", import.meta.url), "utf8");
const server = readFileSync(new URL("./cryptoDeposits.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../drizzle/0142_crypto_deposits.sql", import.meta.url), "utf8");
const journal = readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8");
const schema = readFileSync(new URL("../drizzle/schema.ts", import.meta.url), "utf8");
const portalMigrations = readFileSync(new URL("../scripts/apply-portal-migrations.mjs", import.meta.url), "utf8");

describe("crypto deposit contract", () => {
  it("supports only BTC, ETH and USDT and keeps the shared model framework-free", () => {
    expect(shared).toContain('export const CRYPTO_DEPOSIT_CHAINS = ["BTC", "ETH", "USDT"] as const');
    expect(shared).toContain("Deposits are supported in BTC, ETH and USDT only.");
    expect(shared).toContain("export const DEFAULT_USDT_CONTRACT");
    // The shared module must not import server-only code or a network/key library.
    expect(shared).not.toMatch(/from\s+["']\.\/db/);
    expect(shared).not.toMatch(/from\s+["']\.\.\/server/);
    expect(shared).not.toMatch(/\b(bitcoinjs|ethers|viem|bip32)\b/);
  });

  it("stores only public key material — no private key or seed in the deposit service", () => {
    // The internet-facing deposit service must never hold spendable key material.
    expect(server).not.toContain("privateKey");
    expect(server).not.toContain("mnemonic");
    expect(server).not.toContain("xprv");
    // It can create addresses (watch-only) but exposes no spend path.
    expect(server).not.toContain("sendTransaction");
    expect(server).not.toContain("broadcast");
  });

  it("creates the four additive tables in a tracked migration", () => {
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS `crypto_deposit_addresses`");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS `crypto_deposit_derivation_counters`");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS `crypto_deposits`");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS `crypto_deposit_audit_events`");
    // One permanent address per customer per chain; no reuse across customers.
    expect(migration).toContain("UNIQUE KEY `crypto_deposit_addresses_user_chain` (`userId`, `chain`)");
    expect(migration).toContain("UNIQUE KEY `crypto_deposit_addresses_chain_address` (`chain`, `address`)");
    // A payment can never be recorded (or credited) twice.
    expect(migration).toContain("UNIQUE KEY `crypto_deposits_chain_tx_log` (`chain`, `txHash`, `logIndex`)");
    expect(migration).toContain("`amountMinor` bigint NOT NULL");
    expect(journal).toContain('"tag": "0142_crypto_deposits"');
  });

  it("provisions the tables at runtime so guarded-main hosts still converge", () => {
    expect(server).toContain("export function ensureCryptoDepositSchema");
    expect(server).toContain("CREATE TABLE IF NOT EXISTS crypto_deposit_addresses");
    expect(server).toContain("CREATE TABLE IF NOT EXISTS crypto_deposits");
    expect(server).toContain("CREATE TABLE IF NOT EXISTS crypto_deposit_audit_events");
    expect(server).toContain("CRYPTO_DEPOSIT_MINIMUMS_KEY");
  });

  it("registers the migration and its tables with the portal migration runner", () => {
    expect(portalMigrations).toContain('"0142_crypto_deposits.sql"');
    for (const table of [
      "crypto_deposit_addresses",
      "crypto_deposit_derivation_counters",
      "crypto_deposits",
      "crypto_deposit_audit_events",
    ]) {
      expect(portalMigrations).toContain(`"${table}"`);
    }
  });

  it("mirrors the migration in the Drizzle schema with the same identifiers", () => {
    expect(schema).toContain('mysqlTable("crypto_deposit_addresses"');
    expect(schema).toContain('mysqlTable("crypto_deposit_derivation_counters"');
    expect(schema).toContain('mysqlTable("crypto_deposits"');
    expect(schema).toContain('mysqlTable("crypto_deposit_audit_events"');
    expect(schema).toContain('uniqueIndex("crypto_deposits_chain_tx_log")');
    expect(schema).toContain('uniqueIndex("crypto_deposit_addresses_user_chain")');
  });
});
