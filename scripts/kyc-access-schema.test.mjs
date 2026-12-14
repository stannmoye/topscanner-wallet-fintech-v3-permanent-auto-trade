import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const accessMigration = readFileSync(new URL("../drizzle/0155_kyc_capture_and_withdrawal_limits.sql", import.meta.url), "utf8");
const journal = JSON.parse(readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8"));
const migrationRunner = readFileSync(new URL("./guarded-main-migrate.mjs", import.meta.url), "utf8");
const portalAudit = readFileSync(new URL("./audit-portal-schema.mjs", import.meta.url), "utf8");

describe("KYC capture and withdrawal-limit schema (0155)", () => {
  it("declares the three new tables additively", () => {
    for (const table of ["kyc_withdrawal_limits", "kyc_liveness_challenges", "kyc_capture_instructions"]) {
      expect(accessMigration).toContain(`CREATE TABLE IF NOT EXISTS \`${table}\``);
    }
  });

  it("seeds the liveness challenge and capture instruction catalogues idempotently", () => {
    expect(accessMigration).toContain("INSERT IGNORE INTO `kyc_liveness_challenges`");
    expect(accessMigration).toContain("INSERT IGNORE INTO `kyc_capture_instructions`");
    for (const code of ["BLINK", "TURN_LEFT", "TURN_RIGHT", "SMILE", "HOLD_STILL", "MOVE_CLOSER"]) {
      expect(accessMigration).toContain(`'${code}'`);
    }
  });

  it("appends the migration to the main journal in idx order", () => {
    const entry = journal.entries.find((item) => item.tag === "0155_kyc_capture_and_withdrawal_limits");
    expect(entry, "0155 must be registered in drizzle/meta/_journal.json").toBeTruthy();
    expect(entry.idx).toBe(111);
    const idx110 = journal.entries.find((item) => item.idx === 110);
    expect(idx110).toBeTruthy();
    expect(entry.when).toBeGreaterThan(idx110.when);
  });

  it("reconciles the tables during main migrations so a partially-migrated host self-heals", () => {
    expect(migrationRunner).toContain("async function reconcileKycAccessSchema(");
    expect(migrationRunner).toContain('"kyc_withdrawal_limits", "kyc_liveness_challenges", "kyc_capture_instructions"');
    expect(migrationRunner).toContain('"kyc-access-schema-reconciliation"');
    expect(migrationRunner).toContain("0155_kyc_capture_and_withdrawal_limits.sql");
  });

  it("is covered by the read-only portal schema audit", () => {
    expect(portalAudit).toContain("0155_kyc_capture_and_withdrawal_limits.sql");
  });

  it("leaves withdrawal-limit enforcement off until an administrator enables it", () => {
    // The migration only creates tables and seeds catalogues; it must never flip
    // the enforce flag on, so rollout cannot change withdrawal behaviour.
    expect(accessMigration).not.toMatch(/withdrawal_limit_enforced[^;]*'1'/);
  });
});
