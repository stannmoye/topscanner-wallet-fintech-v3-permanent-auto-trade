import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Stage A of the KYC completion: the stage builder, provider strategies, risk
// rule weights and rejection-reason catalogue are all administrator-editable, and
// the stage gating reads the administrator-maintained dependency graph. These
// source-contract assertions pin the wiring between the admin editors, the tRPC
// endpoints and the permission map, and confirm the superseded per-stage limit
// column is retired.

const kycServer = readFileSync(new URL("./kyc.ts", import.meta.url), "utf8");
const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
const permissions = readFileSync(new URL("../shared/admin-permissions.ts", import.meta.url), "utf8");
const controlCenter = readFileSync(new URL("../client/src/components/AdminKycControlCenter.tsx", import.meta.url), "utf8");
const migrationUrl = new URL("../drizzle/0157_kyc_single_limit_source.sql", import.meta.url);

describe("KYC administrator governance (stage builder, providers, risk)", () => {
  it("exposes the governance server functions", () => {
    for (const name of ["getKycAdminConfig", "updateKycStageConfig", "updateKycProviderStrategies", "updateKycRiskRules", "updateKycRejectionReasons"]) {
      expect(kycServer).toContain(`export async function ${name}`);
    }
    expect(kycServer).toContain("assertAcyclicDependencies");
  });

  it("drives stage gating from the administrator-maintained dependency graph", () => {
    expect(kycServer).toContain("SELECT dependsOnStageCode FROM kyc_stage_dependencies WHERE stageCode=?");
    expect(kycServer).toContain("SELECT code FROM kyc_stages WHERE enabled=0");
  });

  it("registers the governance tRPC endpoints", () => {
    expect(routers).toContain("kycAdminConfig: adminProcedure.query(");
    for (const name of ["updateKycStageConfig", "updateKycProviderStrategies", "updateKycRiskRules", "updateKycRejectionReasons"]) {
      expect(routers).toContain(`${name}: adminProcedure.input(`);
    }
  });

  it("maps every new endpoint to the verification-risk permission group", () => {
    for (const name of ["kycAdminConfig", "updateKycStageConfig", "updateKycProviderStrategies", "updateKycRiskRules", "updateKycRejectionReasons"]) {
      expect(permissions).toContain(`${name}: "verification-risk"`);
    }
  });

  it("renders the governance region in the admin control center", () => {
    expect(controlCenter).toContain('{ id: "governance"');
    expect(controlCenter).toContain('{region === "governance" && renderGovernance()}');
    expect(controlCenter).toContain("trpc.adminOperations.kycAdminConfig.useQuery");
    expect(controlCenter).toContain("saveStages.mutate({ stages:");
    expect(controlCenter).toContain("saveProviders.mutate({ rows:");
    expect(controlCenter).toContain("saveRisk.mutate({ rows:");
    expect(controlCenter).toContain("saveReasons.mutate({ rows:");
    expect(controlCenter).toContain("What each level unlocks");
  });

  it("retires the superseded per-stage transactionLimitMinor column", () => {
    expect(existsSync(migrationUrl)).toBe(true);
    const migration = readFileSync(migrationUrl, "utf8");
    expect(migration).toContain("DROP COLUMN `transactionLimitMinor`");
    const auditScript = readFileSync(new URL("../scripts/audit-portal-schema.mjs", import.meta.url), "utf8");
    expect(auditScript).toContain('[["kyc_stage_requirements","transactionLimitMinor"]]');
  });
});
