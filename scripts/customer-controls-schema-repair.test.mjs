import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const registrationMigration = readFileSync(new URL("../drizzle/0148_registration_email_verification.sql", import.meta.url), "utf8");
const termsMigration = readFileSync(new URL("../drizzle/0150_customer_terms_acceptance.sql", import.meta.url), "utf8");
const journal = JSON.parse(readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8"));
const migrationRunner = readFileSync(new URL("./guarded-main-migrate.mjs", import.meta.url), "utf8");
const portalRunner = readFileSync(new URL("./apply-portal-migrations.mjs", import.meta.url), "utf8");

describe("customer_controls portal-column drift repair", () => {
  it("declares the registration and Terms columns additively", () => {
    expect(registrationMigration).toContain("ADD COLUMN IF NOT EXISTS `registrationVerified` tinyint(1) NOT NULL DEFAULT 1");
    expect(termsMigration).toContain("ADD COLUMN IF NOT EXISTS `termsAcceptedVersion` varchar(40) NOT NULL DEFAULT ''");
    expect(termsMigration).toContain("ADD COLUMN IF NOT EXISTS `termsAcceptedAt` timestamp NULL");
    expect(termsMigration).toContain("ADD COLUMN IF NOT EXISTS `termsDeclinedAt` timestamp NULL");
  });

  it("keeps the columns in the portal-only chain so a main-migration host never gets them otherwise", () => {
    const tags = journal.entries.map((entry) => entry.tag);
    expect(tags).not.toContain("0148_registration_email_verification");
    expect(tags).not.toContain("0150_customer_terms_acceptance");
    expect(portalRunner).toContain('"0148_registration_email_verification.sql"');
    expect(portalRunner).toContain('"0150_customer_terms_acceptance.sql"');
  });

  it("reconciles the missing columns during main migrations so admin create-customer cannot 500", () => {
    expect(migrationRunner).toContain("async function reconcileCustomerControlsSchema(");
    expect(migrationRunner).toContain("0148_registration_email_verification.sql");
    expect(migrationRunner).toContain("0150_customer_terms_acceptance.sql");
    expect(migrationRunner).toContain('"registrationVerified", "termsAcceptedVersion", "termsAcceptedAt", "termsDeclinedAt"');
    expect(migrationRunner).toContain('"customer-controls-schema-reconciliation"');
  });
});
