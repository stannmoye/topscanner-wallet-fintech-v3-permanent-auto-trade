import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const schema = readFileSync(new URL("../drizzle/schema.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../drizzle/0089_trading_popup_policy_ranges.sql", import.meta.url), "utf8");
const policySchemaMigration = readFileSync(new URL("../drizzle/0088_trading_package_policy_schema_reconciliation.sql", import.meta.url), "utf8");
const snapshotMigration = readFileSync(new URL("../drizzle/0091_trading_popup_trade_snapshots.sql", import.meta.url), "utf8");
const database = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
const router = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
const lifecycle = readFileSync(new URL("./opportunityLifecycle.ts", import.meta.url), "utf8");
const app = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
const policyEditor = readFileSync(new URL("../client/src/components/TradingDeliveryPolicyEditor.tsx", import.meta.url), "utf8");
const workerSchema = readFileSync(new URL("../scripts/worker-schema-contracts.mjs", import.meta.url), "utf8");

describe("administrator-managed Trading popup policy bounds and snapshots", () => {
  it("uses nullable paired policy bounds, approved badge styles and durable event snapshot columns", () => {
    for (const field of ["badgeLabel", "badgeStyle", "minimumPayoutRateBps", "maximumPayoutRateBps", "minimumTradeDurationSeconds", "maximumTradeDurationSeconds"]) {
      expect(schema).toContain(field);
      expect(migration).toContain(field);
      expect(router).toContain(field);
    }
    for (const field of ["policyVersion", "durationSeconds", "badgeLabel", "badgeStyle"]) {
      expect(migration).toContain(field);
      expect(lifecycle).toContain(field);
      expect(workerSchema).toContain(field);
    }
    for (const field of ["configuredProfitRateBps", "configuredDurationSeconds", "configuredPopupDisplaySeconds", "packagePolicyVersionSnapshot", "packageBadgeLabel", "companyReferenceId", "companyDisplayName", "companyLogoUrl", "companyReferenceMetadataJson", "companyReferenceOnly"]) {
      expect(schema).toContain(field);
      expect(snapshotMigration).toContain(field);
      expect(workerSchema).toContain(field);
    }
    expect(migration).toContain("ADD COLUMN IF NOT EXISTS");
    expect(migration).not.toMatch(/\bDROP\s+TABLE\b/i);
    expect(migration).not.toMatch(/\bDELETE\s+FROM\b/i);
  });

  it("selects and snapshots configured popup ranges before trade allocation", () => {
    expect(database).toContain("chooseInclusiveInteger(Number(configured.minimumPayoutRateBps),Number(configured.maximumPayoutRateBps))");
    expect(database).toContain("chooseInclusiveInteger(Number(configured.minimumTradeDurationSeconds),Number(configured.maximumTradeDurationSeconds))");
    expect(database).toContain("isOpportunityDurationWithinBounds(configuredMinimumDuration,configuredMaximumDuration,terms.tradeDurationSeconds)");
    expect(database).toContain("minimumTradeDurationSeconds:Number(selectedPolicy.minimumTradeDurationSeconds)");
    expect(database).toContain("maximumTradeDurationSeconds:Number(selectedPolicy.maximumTradeDurationSeconds)");
    expect(database).toContain("packageSnapshotJson:opportunityGenerationAssignments.packageSnapshotJson");
    expect(database).toContain("validateOpportunityDurationSnapshot(packageSnapshot");
    expect(database).toContain("effectiveDurationSeconds<Number(packagePolicy.minimumTradeDurationSeconds)");
    expect(database).toContain("savedDurationSnapshot.minimumTradeDurationSeconds");
    expect(database).toContain("configuredProfitRateBps,configuredDurationSeconds,configuredPopupDisplaySeconds");
    expect(database).toContain("calculateConfiguredProfitMinor(input.amountMinor,effectiveRateBps)");
    expect(database).toContain("Saved pop-up duration is outside the tier");
    expect(database).toContain("packagePolicyVersionSnapshot:snapshotVersion");
    expect(lifecycle).toContain("SELECT settingValue FROM app_settings WHERE settingKey=? FOR UPDATE");
    expect(lifecycle).toContain("companyReferenceId,companyDisplayName,companyLogoUrl,companyReferenceMetadataJson,companyReferenceOnly");
    expect(lifecycle).toContain("tickerResearchStatus: selection.company.tickerResearchStatus");
    expect(lifecycle).toContain("countryName: selection.company.countryName");
    expect(app).not.toContain("formatCompanyReferenceMetadata");
    expect(app).not.toContain("Company reference only");
    expect(app).not.toContain("Admin-approved company reference");
    expect(app).toContain('const heading=String(popup.companyDisplayName||"").trim()');
    expect(app).toContain('fallbackSymbol.toUpperCase()!=="BRAND"');
    expect(app).toContain("CompanyReferenceLogo name={String(popup.companyDisplayName||heading||symbol)}");
    expect(database).toContain("companyReferenceMetadataJson:tradePositions.companyReferenceMetadataJson");
    expect(policyEditor).toContain("Each newly delivered pop-up selects one rate and one duration inside the saved tier ranges.");
    expect(policyEditor).toContain("existing pop-ups keep their original snapshots.");
  });

  it("re-evaluates already generated pop-ups against the tier's current saved capital range", () => {
    // A generated offer must follow the tier's live saved range, not the range frozen
    // into its generation snapshot, so a changed capital limit applies to the package
    // the customer is currently in. The snapshot still gates the offer's own integrity.
    expect(database).toContain('packageUsdUnitsToNativeMinor(Number(candidatePolicy.minimumTradeUnits),String(offer.currency),currencyRows,offerLiveRateUsd,"minimum")');
    expect(database).toContain("liveMaximum=Math.max(liveMinimum,packageUsdUnitsToNativeMinor(Number(candidatePolicy.maximumTradeUnits)");
    expect(database).not.toContain("const configuredMinimum=generatedOffer?Number(generationSnapshot.packageMinimumMinor)");
    expect(database).toContain("const offerMinimum=generatedOffer?configuredMinimum:Number(offer.minimumMinor)");
    // The returned pop-up and the automatic amount selector read the live saved minimum.
    expect(database).toContain("currency:row.currency,minimumMinor:configuredMinimum,");
    expect(database).toContain("packageMinimumTradeMinor:configuredMinimum,packageMaximumTradeMinor:configuredMaximum");
    // The required-balance display also follows the live saved minimum.
    expect(database).toContain("const liveMinimumByOfferId=new Map<number,number>()");
    expect(database).toContain("requiredMinor:liveMinimumByOfferId.get(Number(row.offerId))??Number(row.popupMinimumMinor)");
    expect(policyEditor).toContain("The saved bound governs the current pop-ups and new offers for this tier");
  });

  it("limits badge styles to the allowlist and validates paired bounds in the service", () => {
    expect(database).toContain('["neutral","blue","purple","gold","green"].includes(badgeStyle)');
    expect(database).toContain("Set both published reward-rate bounds or leave both blank");
    expect(database).toContain("Set both published duration bounds or leave both blank");
    expect(policyEditor).toContain('value="purple"');
    expect(app).toContain("policyRowValid");
  });

  it("fails closed for new or incomplete policy rows and requires a change reason", () => {
    expect(schema).toContain('enabled: boolean("enabled").default(false).notNull()');
    expect(schema).toContain('automaticDelivery: boolean("automaticDelivery").default(false).notNull()');
    expect(schema).toContain('automaticTradingEnabled: boolean("automaticTradingEnabled").default(true).notNull()');
    expect(policySchemaMigration).toContain("`enabled` tinyint(1) NOT NULL DEFAULT 0");
    expect(policySchemaMigration).toContain("`automaticTradingEnabled` tinyint(1) NOT NULL DEFAULT 0");
    expect(migration).toContain("SET `enabled` = 0, `automaticDelivery` = 0, `automaticTradingEnabled` = 0");
    expect(migration).toContain("`minimumPayoutRateBps` IS NULL");
    expect(migration).toContain("`minimumTradeDurationSeconds` IS NULL");
    expect(policyEditor).toContain("Reason for changing Trading tier policies (required for audit)");
    expect(router).toContain("reason: z.string().trim().min(5).max(500)");
    expect(database).toContain("reason:auditReason");
  });
});
