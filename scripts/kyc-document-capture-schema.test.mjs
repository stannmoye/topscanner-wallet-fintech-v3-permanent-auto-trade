import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const captureMigration = readFileSync(new URL("../drizzle/0156_kyc_document_capture.sql", import.meta.url), "utf8");
const journal = JSON.parse(readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8"));
const migrationRunner = readFileSync(new URL("./guarded-main-migrate.mjs", import.meta.url), "utf8");
const portalAudit = readFileSync(new URL("./audit-portal-schema.mjs", import.meta.url), "utf8");

describe("KYC document-capture schema (0156)", () => {
  it("adds the capture columns additively and idempotently", () => {
    for (const [table, column] of [
      ["kyc_documents", "captureMode"],
      ["kyc_documents", "ocrJson"],
      ["kyc_documents", "mrzJson"],
      ["kyc_documents", "qualityJson"],
      ["kyc_documents", "portraitDescriptorJson"],
      ["kyc_face_verifications", "selfieStorageKey"],
    ]) {
      expect(captureMigration).toContain(`ALTER TABLE \`${table}\` ADD COLUMN IF NOT EXISTS \`${column}\``);
    }
  });

  it("seeds short-lived retention for the raw selfie and liveness clip", () => {
    expect(captureMigration).toContain("INSERT IGNORE INTO `kyc_retention_policies`");
    expect(captureMigration).toContain("'selfie_capture'");
    expect(captureMigration).toContain("'liveness_clip'");
  });

  it("appends the migration to the main journal in idx order", () => {
    const entry = journal.entries.find((item) => item.tag === "0156_kyc_document_capture");
    expect(entry, "0156 must be registered in drizzle/meta/_journal.json").toBeTruthy();
    expect(entry.idx).toBe(112);
    const idx111 = journal.entries.find((item) => item.idx === 111);
    expect(idx111).toBeTruthy();
    expect(entry.when).toBeGreaterThan(idx111.when);
  });

  it("reconciles the columns during main migrations so a partially-migrated host self-heals", () => {
    expect(migrationRunner).toContain("async function reconcileKycDocumentCaptureSchema(");
    expect(migrationRunner).toContain('["kyc_documents", "captureMode"]');
    expect(migrationRunner).toContain('["kyc_face_verifications", "selfieStorageKey"]');
    expect(migrationRunner).toContain('"kyc-document-capture-schema-reconciliation"');
    expect(migrationRunner).toContain("0156_kyc_document_capture.sql");
  });

  it("pre-creates the portal-chain KYC v2 tables before applying 0156", () => {
    expect(migrationRunner).toContain("JOURNAL_MIGRATIONS_REQUIRING_KYC_V2");
    expect(migrationRunner).toContain('new Set(["0156_kyc_document_capture"])');
    expect(migrationRunner).toContain("if (JOURNAL_MIGRATIONS_REQUIRING_KYC_V2.has(entry.tag))");
    expect(migrationRunner).toContain("await reconcileKycSchema(connection, root);");
  });

  it("is covered by the read-only portal schema audit", () => {
    expect(portalAudit).toContain("0156_kyc_document_capture.sql");
  });
});
