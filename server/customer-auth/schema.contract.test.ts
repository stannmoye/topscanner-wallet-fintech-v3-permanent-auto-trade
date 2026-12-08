import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Regression pin for the customer-portal authenticator schema self-heal.
//
// The authenticator (TOTP) table is created by the additive portal migration
// chain (drizzle/0060 + 0061), which a host that starts the app from the guarded
// main migrations never runs. When the table is absent, `customer.
// authenticatorStatus` (used by the Account Settings authenticator panel and the
// withdrawal page) 500s. The boot-time and lazy repair below must keep that path
// working on those hosts.
const schema = readFileSync(new URL("./schema.ts", import.meta.url), "utf8");
const db = readFileSync(new URL("../db.ts", import.meta.url), "utf8");
const index = readFileSync(new URL("../_core/index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../../drizzle/0060_customer_totp_authenticators.sql", import.meta.url), "utf8");
const recoveryMigration = readFileSync(new URL("../../drizzle/0061_customer_totp_recovery_codes.sql", import.meta.url), "utf8");

describe("customer authenticator schema self-heal", () => {
  it("creates the additive customer_totp_authenticators table idempotently", () => {
    expect(schema).toContain("export function ensureCustomerAuthenticatorSchema");
    expect(schema).toContain("CREATE TABLE IF NOT EXISTS");
    expect(schema).toContain("customer_totp_authenticators");
    expect(schema).toContain("customer_totp_user_unique");
    // The recoveryCodesHash column comes from the second portal migration; the
    // repair must include it so a host that ran neither (or only the first)
    // still ends with the full table.
    expect(schema).toContain("recoveryCodesHash");
    expect(recoveryMigration).toContain("recoveryCodesHash");
    expect(migration).toContain("customer_totp_authenticators");
  });

  it("repairs from both the boot sequence and the failing read path", () => {
    expect(db).toContain('await import("./customer-auth/schema")');
    expect(db).toContain("await ensureCustomerAuthenticatorSchema();");
    // The read path that 500s on a missing table must self-heal lazily.
    const start = db.indexOf("export async function getCustomerAuthenticatorStatus");
    const end = db.indexOf("export async function", start + 10);
    expect(start).toBeGreaterThan(-1);
    const readPath = db.slice(start, end === -1 ? undefined : end);
    expect(readPath).toContain("ensureCustomerAuthenticatorSchema");
    expect(index).toContain('from "../customer-auth/schema"');
    expect(index).toContain("await ensureCustomerAuthenticatorSchema();");
  });
});
