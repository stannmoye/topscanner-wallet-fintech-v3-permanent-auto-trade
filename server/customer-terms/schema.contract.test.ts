import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Regression pin for the customer Terms & Conditions acceptance schema self-heal.
//
// The acceptance columns live on `customer_controls` and are added by the
// additive portal migration `drizzle/0150_customer_terms_acceptance.sql`. A host
// that starts the app from the guarded main migrations (or whose reconciliation
// step did not run) can lack them, so the first-login gate query 500s. The gate
// must always read the recorded acceptance; a missing column must be repaired at
// boot and on the failing read/write path so the portal is never opened
// unverified.
const schema = readFileSync(new URL("./schema.ts", import.meta.url), "utf8");
const service = readFileSync(new URL("../customerTerms.ts", import.meta.url), "utf8");
const index = readFileSync(new URL("../_core/index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../../drizzle/0150_customer_terms_acceptance.sql", import.meta.url), "utf8");

describe("customer Terms acceptance schema self-heal", () => {
  it("adds the acceptance columns idempotently to customer_controls", () => {
    expect(schema).toContain("export function ensureCustomerTermsSchema");
    expect(schema).toContain("customer_controls");
    expect(schema).toContain("termsAcceptedVersion");
    expect(schema).toContain("termsAcceptedAt");
    expect(schema).toContain("termsDeclinedAt");
    expect(migration).toContain("ADD COLUMN IF NOT EXISTS `termsAcceptedVersion`");
  });

  it("repairs from both the boot sequence and the terms service", () => {
    expect(index).toContain('from "../customer-terms/schema"');
    expect(index).toContain("await ensureCustomerTermsSchema();");
    expect(service).toContain('await import("./customer-terms/schema")');
    expect(service).toContain("ensureCustomerTermsSchema");
  });
});
