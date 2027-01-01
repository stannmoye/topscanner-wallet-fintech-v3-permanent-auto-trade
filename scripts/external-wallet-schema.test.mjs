import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const migration = readFileSync(new URL("../drizzle/0160_customer_external_wallets.sql", import.meta.url), "utf8");
const portalRunner = readFileSync(new URL("./apply-portal-migrations.mjs", import.meta.url), "utf8");
const recoveryStatus = readFileSync(new URL("../installer/migration-recovery-status.mjs", import.meta.url), "utf8");
const runtimeBridge = readFileSync(new URL("./ensure-worker-runtime-schema.mjs", import.meta.url), "utf8");
const schema = readFileSync(new URL("../drizzle/schema.ts", import.meta.url), "utf8");
const audit = readFileSync(new URL("./audit-portal-schema.mjs", import.meta.url), "utf8");

describe("external wallet schema (0160)", () => {
  it("creates both custody-free tables idempotently so a replay is safe", () => {
    for (const table of ["customer_external_wallets", "external_wallet_audit_events"]) {
      expect(migration).toContain(`CREATE TABLE IF NOT EXISTS \`${table}\``);
    }
    // One link per wallet type per customer.
    expect(migration).toContain("UNIQUE KEY `customer_external_wallets_user_type` (`userId`, `walletType`)");
  });

  it("keeps the columns the schema declares and the verifier requires", () => {
    for (const fragment of [
      "`walletType` varchar(16) NOT NULL",
      "`identifier` varchar(160) NOT NULL",
      "`status` varchar(24) NOT NULL DEFAULT 'pending_verification'",
      "`flagged` tinyint(1) NOT NULL DEFAULT 0",
      "`actorType` varchar(16) NOT NULL",
      "`event` varchar(40) NOT NULL",
    ]) {
      expect(migration).toContain(fragment);
    }
  });

  it("registers the migration in the tracked portal runner and recovery diagnostics", () => {
    expect(portalRunner).toContain('"0160_customer_external_wallets.sql"');
    expect(recoveryStatus).toContain('"0160_customer_external_wallets.sql"');
  });

  it("bridges the same DDL in the worker runtime schema stage so every host converges", () => {
    expect(runtimeBridge).toContain("drizzle/0160_customer_external_wallets.sql");
    expect(runtimeBridge).toContain("await executeCompatibleMigrationSql(db, externalWalletMigration)");
    // The bridge must run before the worker-schema contract assertion.
    expect(runtimeBridge.indexOf("await executeCompatibleMigrationSql(db, externalWalletMigration)"))
      .toBeLessThan(runtimeBridge.lastIndexOf("await assertWorkerSchemaContracts(db)"));
  });

  it("declares both tables in the Drizzle schema so verification requires them", () => {
    expect(schema).toContain('mysqlTable("customer_external_wallets"');
    expect(schema).toContain('mysqlTable("external_wallet_audit_events"');
  });

  it("is covered by the read-only portal schema audit", () => {
    expect(audit).toContain("0160_customer_external_wallets.sql");
  });
});
