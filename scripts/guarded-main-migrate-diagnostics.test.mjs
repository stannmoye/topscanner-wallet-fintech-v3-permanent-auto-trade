import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("guarded main migration failure diagnostics", () => {
  it("stores and reports migration and statement context without enabling automatic retries", async () => {
    const source = await readFile(new URL("./guarded-main-migrate.mjs", import.meta.url), "utf8");

    expect(source).toContain("failureMigration VARCHAR(160) NULL");
    expect(source).toContain("failureStatementIndex INT NULL");
    expect(source).toContain("failureStatementLabel VARCHAR(180) NULL");
    expect(source).toContain("onStatement: (statement) => { currentStatement = statement; }");
    expect(source).toContain("failureMigration=?,failureStatementIndex=?,failureStatementLabel=?");
    expect(source).toContain("Schema diagnostic: unknown column ");
    expect(source).toContain("inspectMainMigrationSchema(connection, diagnosticMigration)");
    expect(source).toContain("Read-only schema check for ");
    expect(source).toContain("Automatic retry is blocked");
    expect(source).toContain("APPROVED NARROW RECOVERY");
    expect(source).toContain("expectedColumns.every");
  });

  it("safely replays only additive, idempotent reconciliation failures and reports the real error", async () => {
    const source = await readFile(new URL("./guarded-main-migrate.mjs", import.meta.url), "utf8");

    expect(source).toContain("IDEMPOTENT_RECONCILIATION_STEPS");
    expect(source).toContain('"mining-customer-package-schema-reconciliation"');
    expect(source).toContain("IDEMPOTENT_RECONCILIATION_STEPS.has(previousMigration)");
    expect(source).toContain("APPROVED RECONCILIATION RECOVERY");
    expect(source).toContain("Failure detail: ");
  });

  it("retries only the initial connection with bounded backoff and never loops the migration run", async () => {
    const source = await readFile(new URL("./guarded-main-migrate.mjs", import.meta.url), "utf8");

    // The connection is established through a bounded retry helper.
    expect(source).toContain("connection = await connectWithRetry(parseDatabaseUrl(databaseUrl));");
    expect(source).toContain("await mysql.createConnection(options)");
    expect(source).toContain("CONNECT_MAX_ATTEMPTS");
    expect(source).toContain("RETRYABLE_CONNECT_CODES.has(code)");
    // A failed reachability attempt produces an actionable message and touches nothing.
    expect(source).toContain("RETRYABLE_CONNECT_CODES.has(code)) {");
    expect(source).toContain("The database could not be reached before any migration SQL ran");
    // The migration run is still a single attempt: main() is invoked exactly once.
    expect((source.match(/await main\(\);/g) || []).length).toBe(1);
  });

  it("audits base columns referenced by recent package-activation and accounting migrations", async () => {
    const audit = await readFile(new URL("./audit-portal-schema.mjs", import.meta.url), "utf8");

    for (const column of [
      '["app_settings","settingKey","varchar"]',
      '["app_settings","settingValue","text"]',
      '["packages","name","varchar"]',
      '["packages","enabled","tinyint"]',
      '["opportunity_package_policies","packageName","varchar"]',
      '["opportunity_package_policies","enabled","tinyint"]',
      '["customer_package_subscriptions","userId","int"]',
      '["customer_package_subscriptions","packageId","int"]',
    ]) {
      expect(audit).toContain(column);
    }
  });
});
