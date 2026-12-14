import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Stage B of the KYC completion (Phase 5): sanctions / PEP screening and risk
// scoring. Screening runs offline against administrator-imported public watchlist
// rows, so these source-contract assertions pin the server engine, the tRPC
// endpoints, the permission map, the admin region, and the additive migration
// that backs the new table.

const kycServer = readFileSync(new URL("./kyc.ts", import.meta.url), "utf8");
const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
const permissions = readFileSync(new URL("../shared/admin-permissions.ts", import.meta.url), "utf8");
const controlCenter = readFileSync(new URL("../client/src/components/AdminKycControlCenter.tsx", import.meta.url), "utf8");
const guardedMigrate = readFileSync(new URL("../scripts/guarded-main-migrate.mjs", import.meta.url), "utf8");
const auditScript = readFileSync(new URL("../scripts/audit-portal-schema.mjs", import.meta.url), "utf8");
const journal = JSON.parse(readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8")) as { entries: Array<{ idx: number; when: number; tag: string }> };
const migrationUrl = new URL("../drizzle/0158_kyc_screening_entries.sql", import.meta.url);

describe("KYC screening & risk scoring (Phase 5)", () => {
  it("exposes the screening server functions", () => {
    for (const name of ["getKycScreeningConfig", "updateKycScreeningConfig"]) {
      expect(kycServer).toContain(`export async function ${name}`);
    }
    expect(kycServer).toContain("export async function runScreening");
  });

  it("screens offline against public lists and scores with the configured rules", () => {
    expect(kycServer).toContain('const SCREENING_PROVIDER = "GOVERNMENT_LIST_OFFLINE"');
    expect(kycServer).toContain("screenAgainstLists(");
    expect(kycServer).toContain("scoreRisk(");
    expect(kycServer).toContain("FROM kyc_screening_entries WHERE enabled=1");
    expect(kycServer).toContain("FROM kyc_risk_rules");
    expect(kycServer).toContain('audit("SCREENING_COMPLETED"');
  });

  it("registers the screening tRPC endpoints", () => {
    expect(routers).toContain("kycScreeningConfig: adminProcedure.query(");
    expect(routers).toContain("updateKycScreeningConfig: adminProcedure.input(");
    expect(routers).toContain("runKycScreening: adminProcedure.input(");
  });

  it("maps every screening endpoint to the verification-risk permission group", () => {
    for (const name of ["kycScreeningConfig", "updateKycScreeningConfig", "runKycScreening"]) {
      expect(permissions).toContain(`${name}: "verification-risk"`);
    }
  });

  it("renders the screening region in the admin control center", () => {
    expect(controlCenter).toContain('{ id: "screening", label: "Screening & risk"');
    expect(controlCenter).toContain('{region === "screening" && renderScreening()}');
    expect(controlCenter).toContain("trpc.adminOperations.kycScreeningConfig.useQuery");
    expect(controlCenter).toContain("saveScreening.mutate({ entries:");
    expect(controlCenter).toContain("runScreening.mutate({ profileId })");
  });

  it("ships the additive kyc_screening_entries migration", () => {
    expect(existsSync(migrationUrl)).toBe(true);
    const migration = readFileSync(migrationUrl, "utf8");
    expect(migration).toContain("CREATE TABLE IF NOT EXISTS `kyc_screening_entries`");
  });

  it("registers 0158 in the journal after 0157 with an increasing timestamp", () => {
    const entry = journal.entries.find((row) => row.tag === "0158_kyc_screening_entries");
    const previous = journal.entries.find((row) => row.tag === "0157_kyc_single_limit_source");
    expect(entry, "0158 journal entry missing").toBeTruthy();
    expect(previous, "0157 journal entry missing").toBeTruthy();
    expect(previous!.idx + 1).toBe(entry!.idx);
    expect(entry!.when).toBeGreaterThan(previous!.when);
  });

  it("reconciles the screening schema in the guarded migration runner", () => {
    expect(guardedMigrate).toContain("reconcileKycScreeningSchema");
    expect(guardedMigrate).toContain('"0158_kyc_screening_entries.sql"');
    expect(guardedMigrate).toContain('"kyc_screening_entries"');
  });

  it("audits the screening table and columns in the portal schema audit", () => {
    expect(auditScript).toContain('"0158_kyc_screening_entries.sql"');
    expect(auditScript).toContain('"kyc_screening_entries"');
    expect(auditScript).toContain('["kyc_screening_entries","listCode","varchar"]');
  });
});
