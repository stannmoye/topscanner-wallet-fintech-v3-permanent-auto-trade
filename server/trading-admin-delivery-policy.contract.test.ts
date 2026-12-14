import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const app = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
const policyEditor = readFileSync(new URL("../client/src/components/TradingDeliveryPolicyEditor.tsx", import.meta.url), "utf8");
const policyValidator = readFileSync(new URL("../client/src/trading-policy-validation.ts", import.meta.url), "utf8");
const policyBounds = readFileSync(new URL("../shared/trading-tier-policy-bounds.ts", import.meta.url), "utf8");
const retryEditor = readFileSync(new URL("../client/src/components/AdminDeliveryRetryPolicy.tsx", import.meta.url), "utf8");
const router = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
const database = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
const packagePolicySource = readFileSync(new URL("./modules/package-opportunity-policy.ts", import.meta.url), "utf8");
const schema = readFileSync(new URL("../drizzle/schema.ts", import.meta.url), "utf8");
const staticGuide = readFileSync(new URL("../client/public/trade-admin-guide.html", import.meta.url), "utf8");

describe("administrator Trading delivery policy controls", () => {
  it("keeps tier timing, financial retry, concurrency and reward fields in the tier editor while delivery retry has one owner", () => {
    for (const field of [
      "schedulingPeriod", "minIntervalSeconds", "maxIntervalSeconds",
      "completionDisplaySeconds", "postCompletionIntervalSeconds",
      "tradeRetryDelaySeconds",
      "minSettlementDelaySeconds", "maxSettlementDelaySeconds",
      "minimumRewardBps",
    ]) {
      expect(policyEditor).toContain(field);
      expect(router).toContain(field);
      expect(schema).toContain(field);
    }
    // The conflicting allocation-cap fields remain persisted (schema/router) and
    // typed for compatibility, but are no longer editable in the tier editor.
    for (const field of ["maxTradeAttemptsPerDay", "maxDailyRewardMinor", "maxRewardPerTradeMinor"]) {
      expect(policyEditor).not.toContain(`updateRow(index,"${field}"`);
      expect(policyEditor).not.toContain(`value={row.${field}}`);
      expect(router).toContain(field);
      expect(schema).toContain(field);
    }
    // Dead settings with no runtime reader were removed end-to-end: the card
    // close policy, the per-tier daily successful-trade ceiling and the
    // concurrent active-trade cap are gone from the editor, the router schema
    // and the database schema.
    for (const field of ["closePolicy", "maxSuccessfulTradesPerDay", "maxConcurrentActiveTrades"]) {
      expect(policyEditor).not.toContain(field);
      expect(router).not.toContain(field);
      expect(schema).not.toContain(field);
    }
    expect(app).toContain("trpc.adminOperations.globalTradeControls.useQuery");
    expect(app).toContain("trpc.adminOperations.updateGlobalTradeControl.useMutation");
    expect(app).toContain('section==="tradeRetryPolicy"&&<Suspense');
    expect(app).toContain("<AdminDeliveryRetryPolicy/>");
    expect(policyEditor).not.toContain("maxDeliveryAttempts");
    expect(retryEditor).toContain("Maximum delivery attempts");
    expect(retryEditor).toContain('api.updateDeliveryRetryPolicy.useMutation()');
    expect(retryEditor).toContain('maxAttempts: attempts');
    expect(retryEditor).toContain("Delivery-specific retry intervals (seconds)");
    expect(app).toContain("minimumPayoutRateBps:x.minimumPayoutRateBps??null");
    expect(app).toContain('companyRotationCountryNames:x.companyRotationCountryNames??""');
    expect(app).not.toContain('{ key: "enabled", label: "Tier policy" }');
    expect(app).not.toContain('aria-checked={active}');
    expect(app).toContain("({...x,packageName:x.packageName");
    for (const binding of [
      "value={row.minIntervalSeconds}",
      "value={row.maxIntervalSeconds}",
    ]) expect(policyEditor).toContain(binding);
    // The removed conflicting caps are no longer bound in the tier editor.
    for (const binding of [
      "value={row.maxTradeAttemptsPerDay}",
      "value={row.maxDailyRewardMinor}",
    ]) expect(policyEditor).not.toContain(binding);
  });

  it("routes the Customer tiers menu to the editable package catalogue", () => {
    expect(app).toContain('(!focus||focus==="tiers")&&<AdminTradingPackageCatalogue/>');
    expect(app).toContain('section==="packages"&&<AdminPackages focus={focus as "tiers"|"policy"|"quotas"');
  });

  it("submits only changed tier policy fields and rejects global master fields at the tier API", () => {
    expect(app).toContain("function AdminTradingPolicySettings(");
    expect(app).toContain("buildChangedPolicyPatches(policyBaseline,policyRows,TRADING_TIER_POLICY_PATCH_KEYS)");
    expect(router).not.toContain("maxPopupsPerDay: z.number().int().min(1).max(1000).optional()");
    expect(router).not.toContain("maxVisibleOffers: z.number().int().min(1).max(10000).optional()");
    expect(router).not.toContain("popupDisplayTargetSeconds: z.number().int().min(1).max(86400).optional()");
    expect(policyEditor).not.toContain("Expanded pop-up display duration");
    expect(app).not.toContain("row.popupDisplayTargetSeconds<=86400");
    // Item 32 moved every per-tier field bound into the shared module consumed
    // by the client validator; the completion-display bound is validated there.
    expect(policyValidator).toContain("TRADING_TIER_POLICY_NUMERIC_BOUNDS");
    expect(policyBounds).toContain("completionDisplaySeconds: { min: 1, max: 3600 }");
    expect(router).toContain("minimumTradeUnits: z.number().int().min(1).max(2147483647).optional()");
    const start = router.indexOf("updatePackagePolicies: adminProcedure.input");
    const end = router.indexOf("createOffer: adminProcedure.input", start);
    const tierMutation = router.slice(start, end);
    for (const field of ["enabled", "automaticDelivery", "companyRotationEnabled", "randomizationEnabled", "burstEnabled", "automaticTradingEnabled", "requirePreviousSettlement"]) {
      expect(tierMutation).not.toContain(`${field}: z.boolean().optional()`);
    }
    expect(tierMutation).toContain("}).strict()).min(1).max(1000)");
    expect(tierMutation).not.toContain("maxDeliveryAttempts");
    expect(database).toContain("const TRADING_TIER_POLICY_PATCH_KEYS = new Set<string>(PACKAGE_OPPORTUNITY_POLICY_PATCH_KEYS);");
    expect(database).toContain("Per-tier Trading policy cannot update global or unknown fields");
    const packagePatchKeysStart = packagePolicySource.indexOf("export const PACKAGE_OPPORTUNITY_POLICY_PATCH_KEYS = [");
    const packagePatchKeysEnd = packagePolicySource.indexOf("] as const", packagePatchKeysStart);
    expect(packagePatchKeysStart).toBeGreaterThanOrEqual(0);
    expect(packagePolicySource.slice(packagePatchKeysStart, packagePatchKeysEnd)).not.toContain("maxDeliveryAttempts");
    expect(database).toContain("resolveEffectivePackageOpportunityPolicy(policy.packageName,current,supplied,updatedBy)");
    expect(packagePolicySource).toContain("PACKAGE_OPPORTUNITY_POLICY_PATCH_KEYS");
    expect(packagePolicySource).not.toContain('"automaticTradingEnabled"');
  });

  it("merges partial policy updates against locked rows before a transactional, versioned and audited write", () => {
    expect(database).toContain("const requested=policies.map(policy=>");
    expect(database).toContain("await db.transaction(async tx=>");
    const rowLock = database.indexOf('where(eq(opportunityPackagePolicies.packageName,policy.packageName)).limit(1).for("update")');
    const merge = database.indexOf("resolveEffectivePackageOpportunityPolicy(policy.packageName,current,supplied,updatedBy)");
    const validation = database.indexOf("validatePackageAutomationPolicy(automation)", merge);
    expect(rowLock).toBeGreaterThanOrEqual(0);
    expect(merge).toBeGreaterThan(rowLock);
    expect(validation).toBeGreaterThan(merge);
    expect(database).toContain("const nextVersion=current?currentVersion+1:1");
    expect(database).toContain('action:"trading_delivery_policy_updated"');
    expect(database).toContain("validatePackageAutomationPolicy(automation)");
    expect(router).toContain("minSettlementDelaySeconds: z.number().int().min(0).max(604800).optional()");
    expect(router).toContain("updatePackagePolicies: adminProcedure.input");
    expect(app).toContain('onError:error=>{setPolicyMessageKind("error");setPolicyMessage(error.message)}');
    expect(app).toContain('setPolicyMessage("Enter at least 5 characters explaining this policy change.");');
  });

  it("keeps the single opportunity duration authoritative and the post-completion delay presentation-only", () => {
    expect(policyEditor).toContain("sets the trade duration, and the popup remains visible for that duration plus the short post-completion delay.");
    expect(policyEditor).toContain("only opportunity/trade duration range");
    expect(app).toContain("existing customer and trade snapshots were preserved.");
    expect(policyEditor).toContain("This is a minimum eligibility constraint, not a generated or guaranteed return.");
    expect(database).toContain("packagePolicyVersionSnapshot:snapshotVersion");
  });

  it("keeps the static admin guide honest about enforced pending caps and shared delivery retries", () => {
    expect(staticGuide).toContain("per-customer/per-package pending-delivery cap is enforced");
    expect(staticGuide).not.toContain("not enforced by the delivery worker");
    expect(staticGuide).not.toContain("does not read this field");
    expect(staticGuide).toContain("Shared delivery retry policy");
    expect(staticGuide).toContain("each new opportunity receives its own trade-duration value within that range");
    expect(staticGuide).toContain("Post-completion card display delay");
    expect(staticGuide).toContain("<strong>Per-tier Settings</strong>");
    expect(staticGuide).not.toContain("<strong>Post-completion Display Delay</strong>");
    expect(staticGuide).not.toContain("Per-tier Pop-up Display");
  });
});
