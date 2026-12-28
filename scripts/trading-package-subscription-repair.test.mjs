import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(new URL("../drizzle/0078_trading_customer_package_subscription_repair.sql", import.meta.url), "utf8");
const journal = JSON.parse(readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8"));
const migrationRunner = readFileSync(new URL("./guarded-main-migrate.mjs", import.meta.url), "utf8");

describe("Trading customer package subscription schema repair", () => {
  it("repairs every subscription field read by the customer package catalogue", () => {
    for (const column of [
      "userId",
      "packageId",
      "startsAt",
      "expiresAt",
      "status",
      "activationKey",
      "termsSnapshotJson",
      "qualifyingBalanceUsdMinor",
      "packageTermsVersion",
      "activatedAt",
      "createdAt",
    ]) {
      expect(migration).toContain("`" + column + "`");
    }
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS `customer_package_subscriptions`");
    expect(migration).toContain("ALTER TABLE `customer_package_subscriptions`");
  });

  it("does not silently turn unverified legacy rows into active subscriptions", () => {
    expect(migration).toContain("DEFAULT 'expired'");
    expect(migration).not.toContain("UPDATE `customer_package_subscriptions` SET `status`='active'");
  });

  it("registers the repair as a forward-only migration after the current journal", () => {
    const entries = journal.entries;
    const entry = entries.find((item) => item.tag === "0078_trading_customer_package_subscription_repair");
    expect(entry).toBeDefined();
    expect(entry.idx).toBe(entries.indexOf(entry));
    expect(entries[entry.idx - 1].tag).toBe("0077_trading_package_catalogue_schema_repair");
    expect(entries[entry.idx + 1].tag).toBe("0079_trade_settlement_timing_schema_repair");
    // Append-only integrity: idx equals array position, and from the trading chain
    // onward `when` strictly increases. Replaces a fixed tail tag snapshot that went
    // stale on every later append.
    entries.forEach((item, index) => expect(item.idx).toBe(index));
    const appendOnlyStart = entries.findIndex((item) => item.tag === "0072_wallet_ledger_reconciliation_indexes");
    expect(appendOnlyStart).toBeGreaterThanOrEqual(0);
    for (let index = appendOnlyStart + 1; index < entries.length; index += 1) {
      expect(entries[index].when).toBeGreaterThan(entries[index - 1].when);
    }
    expect(entry.when).toBeGreaterThan(entries.slice(0, entry.idx).reduce((latest, item) => Math.max(latest, item.when), 0));
  });

  it("repairs live schema drift even when migration history says the files were already applied", () => {
    expect(migrationRunner).toContain("async function reconcileTradingPackageSchema(");
    expect(migrationRunner).toContain("information_schema.columns");
    expect(migrationRunner).toContain("0077_trading_package_catalogue_schema_repair.sql");
    expect(migrationRunner).toContain("0078_trading_customer_package_subscription_repair.sql");
    expect(migrationRunner).toContain("Trading package schema verification failed after additive repair");
    expect(migrationRunner).toContain('currentMigration = "trading-package-schema-drift-reconciliation"');
  });
});
