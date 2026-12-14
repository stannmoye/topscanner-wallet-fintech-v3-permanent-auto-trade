import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const schema = read("../drizzle/schema.ts");
const editor = read("../client/src/components/TradingDeliveryPolicyEditor.tsx");
const router = read("./routers.ts");
const bounds = read("../shared/trading-tier-policy-bounds.ts");
const migrator = read("../scripts/guarded-main-migrate.mjs");
const migration = read("../drizzle/0154_retire_dormant_tier_policy_controls.sql");
const journal = JSON.parse(read("../drizzle/meta/_journal.json"));

// Settings that were persisted and validated but never read by any runtime path.
const REMOVED_COLUMNS = [
  "popupDisplayTargetSeconds",
  "maxDeliveryAttempts",
  "maxSuccessfulTradesPerDay",
  "maxConcurrentActiveTrades",
  "closePolicy",
];

describe("dormant per-tier policy controls removal (0154)", () => {
  it("registers migration 0154 in the main-migration journal after 0153", () => {
    const tag = "0154_retire_dormant_tier_policy_controls";
    const index = journal.entries.findIndex((entry: any) => entry.tag === tag);
    expect(index).toBeGreaterThan(-1);
    expect(journal.entries[index - 1]?.tag).toBe("0153_retire_global_popup_timing_controls");
    expect(journal.entries[index]?.idx).toBe(110);
    expect(journal.entries[index]?.breakpoints).toBe(true);
  });

  it("drops the dormant columns and the per-customer opportunity gate table", () => {
    for (const column of REMOVED_COLUMNS) {
      expect(migration).toContain(`DROP COLUMN \`${column}\``);
    }
    expect(migration).toContain("ALTER TABLE `opportunity_package_policies`");
    expect(migration).toContain("DROP TABLE IF EXISTS `customer_opportunity_rules`");
  });

  it("removes the columns and the opportunity-gate table from the schema", () => {
    for (const column of REMOVED_COLUMNS) {
      expect(schema).not.toContain(column);
    }
    expect(schema).not.toContain("customerOpportunityRules");
    expect(schema).not.toContain("customer_opportunity_rules");
  });

  it("no longer offers, validates, requires or bounds the removed settings", () => {
    for (const column of REMOVED_COLUMNS) {
      expect(editor).not.toContain(column);
      expect(router).not.toContain(column);
      expect(bounds).not.toContain(column);
      expect(migrator).not.toContain(column);
    }
  });
});
