import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adminNavigationGroups } from "./admin-navigation";
import { tradeSettingsOwnershipRegistry, tradeSettingsRouteOwnerIds } from "./trade-settings-ownership";
import { TRADING_TIER_POLICY_PATCH_KEYS } from "./trading-policy-patches";

const tierEditorSource = readFileSync(new URL("./components/TradingDeliveryPolicyEditor.tsx", import.meta.url), "utf8");
const operationsPagesSource = readFileSync(new URL("./components/AdminOperationsPages.tsx", import.meta.url), "utf8");
const adminAppSource = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const feeEditorSource = readFileSync(new URL("./components/AdminPackageFeeEditor.tsx", import.meta.url), "utf8");
const retryEditorSource = readFileSync(new URL("./components/AdminDeliveryRetryPolicy.tsx", import.meta.url), "utf8");
const renderedPolicyFields = [...tierEditorSource.matchAll(/updateRow\(index,\s*"([^"]+)"/g)].map((match) => match[1]);
const expectedPolicyOwners: Record<string, string> = {
  schedulingPeriod: "trade-daily-delivery-caps",
  minimumTradeUnits: "trade-daily-delivery-caps",
  maximumTradeUnits: "trade-daily-delivery-caps",
  minIntervalSeconds: "trade-daily-delivery-caps",
  maxIntervalSeconds: "trade-daily-delivery-caps",
  postCompletionIntervalSeconds: "trade-daily-delivery-caps",
  tradeRetryDelaySeconds: "trade-retries",
  minSettlementDelaySeconds: "trade-retries",
  maxSettlementDelaySeconds: "trade-retries",
  completionDisplaySeconds: "trade-daily-delivery-caps",
  closePolicy: "trade-daily-delivery-caps",
  badgeLabel: "trade-daily-delivery-caps",
  badgeStyle: "trade-daily-delivery-caps",
  minimumPayoutRateBps: "trade-daily-delivery-caps",
  maximumPayoutRateBps: "trade-daily-delivery-caps",
  minimumTradeDurationSeconds: "trade-daily-delivery-caps",
  maximumTradeDurationSeconds: "trade-daily-delivery-caps",
  minimumRewardBps: "trade-daily-delivery-caps",
  companyRotationCountryNames: "trade-company-rotation",
  companyRotationRepeatPolicy: "trade-company-rotation",
};

describe("Trade Settings ownership registry contract", () => {
  const tradeGroup = adminNavigationGroups.find((group) => group.id === "trade-settings");
  const tradeRoutes = tradeGroup?.items ?? [];
  const allRoutes = adminNavigationGroups.flatMap((group) => group.items);

  it("uses unique stable keys and exactly the registered Trade Settings navigation owner IDs", () => {
    const keys = tradeSettingsOwnershipRegistry.map((entry) => entry.key);
    const routeIds = tradeSettingsRouteOwnerIds as readonly string[];
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(routeIds).size).toBe(routeIds.length);
    expect(tradeRoutes.length).toBeGreaterThan(0);
    expect(routeIds).toEqual(tradeRoutes.map((route) => route.id));

    const registeredRouteIds = new Set(routeIds);
    const allRouteIds = new Set(allRoutes.map((route) => route.id));
    for (const entry of tradeSettingsOwnershipRegistry) {
      // Worker Health & Recovery is now its own dedicated main menu, so its
      // owner route is a primary route that is intentionally outside Trade Settings.
      expect(allRouteIds.has(entry.ownerRoute), `${entry.key} owner route ${entry.ownerRoute}`).toBe(true);
      if (entry.ownerRoute !== "trade-worker-health") {
        expect(registeredRouteIds.has(entry.ownerRoute), `${entry.key} owner route ${entry.ownerRoute}`).toBe(true);
      }
      expect(allRoutes.filter((route) => route.id === entry.ownerRoute)).toHaveLength(1);
      expect(entry.section.trim().length, `${entry.key} section`).toBeGreaterThan(0);
    }
  });

  it("registers opportunity usage reset as one guarded, audited operational owner", () => {
    const resetOwner = tradeSettingsOwnershipRegistry.find((entry) => entry.key === "trade.opportunityUsage.reset");
    expect(resetOwner).toMatchObject({
      scope: "record",
      ownerRoute: "trade-opportunity-usage-reset",
      saveMutation: "adminOperations.resetOpportunityUsage",
      readQuery: "adminOperations.customers",
      risk: "high",
      availability: "available",
    });
    expect(resetOwner?.validation).toContain("RESET ALL");
    expect(resetOwner?.auditRequirement).toContain("Trade Audit & Policy History");
    expect(resetOwner?.customerImpact).toContain("Wallet, ledger, packages, subscriptions and trade positions are preserved");
    expect(operationsPagesSource).toContain("confirmAllCustomers: true");
    expect(operationsPagesSource).toContain('scope === "all" ? "RESET ALL" : "RESET"');
  });

  it("requires complete scope, explanation, validation, read/write, audit, effect and availability metadata", () => {
    for (const entry of tradeSettingsOwnershipRegistry) {
      for (const field of [
        "key", "ownerRoute", "section", "label", "explanation", "units", "validation",
        "readQuery", "readOwner", "auditRequirement", "effectiveTime", "runtimeConsumer", "customerImpact",
      ] as const) {
        expect(entry[field].trim().length, `${entry.key}.${field}`).toBeGreaterThan(0);
      }
      expect(["global", "package", "record"]).toContain(entry.scope);
      expect(["low", "medium", "high", "locked"]).toContain(entry.risk);
      expect(["available", "locked", "not-available"]).toContain(entry.availability);
      expect(entry.writeOwner).toBe(entry.saveMutation);
      if (entry.availability === "available") {
        expect(entry.saveMutation, `${entry.key} available mutation`).not.toBeNull();
        expect(entry.writeOwner?.trim().length, `${entry.key} write owner`).toBeGreaterThan(0);
      } else {
        expect(entry.saveMutation, `${entry.key} locked/unavailable mutation`).toBeNull();
        expect(entry.writeOwner, `${entry.key} locked/unavailable write owner`).toBeNull();
      }
    }
  });

  it("retires the redundant per-tier pop-up count caps from the ownership registry", () => {
    // The owner-approved simplification makes the package "Daily opportunity
    // entitlement" the single source of truth, so the overlapping per-tier caps
    // are no longer registered as editable owners or navigation routes.
    for (const field of ["maxPopupsPerDay", "maxVisibleOffers", "dailyPopupTarget", "maxPendingDeliveries"]) {
      expect(tradeSettingsOwnershipRegistry.some((entry) => entry.controlContract === `packagePolicies.${field}`), `${field} is not an owner`).toBe(false);
      expect(expectedPolicyOwners[field], `${field} has no registry owner`).toBeUndefined();
    }
    const routeIds = tradeSettingsRouteOwnerIds as readonly string[];
    expect(routeIds).not.toContain("trade-delivery-policy");
    expect(routeIds).not.toContain("trade-delivery-schedule");
    expect(routeIds).not.toContain("trade-popup-display");
  });

  it("matches the existing per-tier policy patch allowlist and mutation/read contract", () => {
    const policyEntries = tradeSettingsOwnershipRegistry.filter((entry) => entry.controlContract?.startsWith("packagePolicies."));
    expect(policyEntries.length).toBeGreaterThan(0);
    const policyContracts = policyEntries.map((entry) => entry.controlContract);
    expect(new Set(policyContracts).size).toBe(policyContracts.length);
    for (const entry of policyEntries) {
      const field = entry.controlContract?.slice("packagePolicies.".length);
      expect(TRADING_TIER_POLICY_PATCH_KEYS, `${entry.key} must be an existing editable policy field`).toContain(field);
      expect(expectedPolicyOwners[field ?? ""], `${field} has one registered owner section`).toBeDefined();
      expect(entry.ownerRoute).toBe(expectedPolicyOwners[field ?? ""]);
      expect(entry.readQuery).toBe("adminOperations.packagePolicies");
      expect(entry.saveMutation).toBe("adminOperations.updatePackagePolicies");
    }
    for (const field of new Set(renderedPolicyFields)) {
      expect(policyEntries.filter((entry) => entry.controlContract === `packagePolicies.${field}`), `${field} is registered once`).toHaveLength(1);
    }

    const tierTerms = tradeSettingsOwnershipRegistry.filter((entry) => entry.controlContract?.startsWith("tradingPackages."));
    expect(tierTerms.map((entry) => entry.controlContract)).toEqual(expect.arrayContaining([
      "tradingPackages.name",
      "tradingPackages.minimumQualifyingBalanceUsdMinor",
      "tradingPackages.durationMonths",
      "tradingPackages.opportunitiesPerDay",
      "tradingPackages.startsAt",
      "tradingPackages.expiresAt",
      "tradingPackages.enabled",
      "tradingPackages.create",
    ]));
    for (const entry of tierTerms) {
      expect(entry.ownerRoute).toBe("trade-tiers-eligibility");
      expect(entry.readQuery).toBe("adminOperations.tradingPackages");
      expect(["adminOperations.updateTradingPackage", "adminOperations.createTradingPackage"]).toContain(entry.saveMutation);
    }
  });

  it("uses the server canonical key for the informational pop-up delivery master", () => {
    const master = tradeSettingsOwnershipRegistry.find((entry) => entry.key === "trade.global.informationalPopupDeliveryEnabled");
    expect(master).toMatchObject({
      scope: "global",
      ownerRoute: "trade-package-configuration",
      readQuery: "adminOperations.globalTradeControls",
      saveMutation: "adminOperations.updateGlobalTradeControl",
      availability: "available",
    });
    expect(tradeSettingsOwnershipRegistry.some((entry) => entry.key === "trade.global.popupDeliveryEnabled")).toBe(false);
  });

  it("registers the four patchable rate-profile fields that have no editor control", () => {
    const editorlessFields: Record<string, string> = {
      minHourlyTarget: "trade.policy.minimumHourlyTarget",
      normalHourlyTarget: "trade.policy.normalHourlyTarget",
      marketInfluenceBps: "trade.policy.marketInfluenceBps",
      maxBurstSize: "trade.policy.maxBurstSize",
    };
    for (const [field, key] of Object.entries(editorlessFields)) {
      expect(TRADING_TIER_POLICY_PATCH_KEYS, `${field} is a patchable server field`).toContain(field);
      expect(renderedPolicyFields, `${field} has no rendered editor`).not.toContain(field);
      const matches = tradeSettingsOwnershipRegistry.filter((entry) => entry.key === key);
      expect(matches, `${field} is registered once`).toHaveLength(1);
      expect(matches[0]).toMatchObject({
        scope: "package",
        ownerRoute: "trade-daily-delivery-caps",
        section: "policy",
        saveMutation: "adminOperations.updatePackagePolicies",
        readQuery: "adminOperations.packagePolicies",
        availability: "available",
      });
      // A patchable control with no editor is represented by omitting controlContract.
      expect(matches[0].controlContract, `${field} must not claim a rendered editor`).toBeUndefined();
    }
  });

  it("registers locked and unavailable controls without mutation owners", () => {
    const byKey = new Map(tradeSettingsOwnershipRegistry.map((entry) => [entry.key, entry]));
    for (const key of ["trade.retry.carryForward"]) {
      const entry = byKey.get(key);
      expect(entry, `${key} is registered`).toBeDefined();
      expect(entry?.saveMutation, `${key} has no mutation`).toBeNull();
      expect(entry?.writeOwner, `${key} has no write owner`).toBeNull();
      expect(["locked", "not-available"]).toContain(entry?.availability);
    }
    expect(byKey.get("trade.automaticFinancialExecution")).toMatchObject({
      scope: "global",
      ownerRoute: "trade-package-configuration",
      saveMutation: "adminOperations.updateGlobalTradeControl",
      readQuery: "adminOperations.globalTradeControls",
      availability: "available",
      risk: "high",
    });
    // The previous-settlement master was removed in the owner-approved
    // allocation simplification; it no longer exists as an owner.
    expect(byKey.get("trade.global.requirePreviousSettlement")).toBeUndefined();
  });

  it("binds audited operational actions to their current owner route contracts", () => {
    const byKey = new Map(tradeSettingsOwnershipRegistry.map((entry) => [entry.key, entry]));
    const catalogueAction = byKey.get("trade.companyCatalogue.bulkStatus");
    expect(catalogueAction?.ownerRoute).toBe("trade-company-catalogue");
    expect(catalogueAction?.saveMutation).toBe("companyCatalogueReference.updateAdminState");
    expect(catalogueAction?.readQuery).toBe("companyCatalogueReference.adminState");

    const recoveryAction = byKey.get("trade.worker.deadQualificationJobRetry");
    expect(recoveryAction?.ownerRoute).toBe("trade-worker-health");
    expect(recoveryAction?.saveMutation).toBe("adminOperations.requeueDeadQualificationJob");
    expect(recoveryAction?.readQuery).toBe("adminOperations.workerHealth");

    for (const key of ["trade.opportunity.publishSingle", "trade.opportunity.publishBulk"] as const) {
      const retiredAction = byKey.get(key);
      expect(retiredAction?.saveMutation).toBeNull();
      expect(retiredAction?.writeOwner).toBeNull();
      expect(retiredAction?.availability).toBe("not-available");
      expect(retiredAction?.risk).toBe("locked");
    }
    for (const [key, mutation] of [
      ["trade.opportunity.close", "adminOperations.closeOffer"],
      ["trade.opportunity.runRetentionCleanup", "adminOperations.runPopupRetention"],
    ] as const) {
      const action = byKey.get(key);
      expect(action?.ownerRoute).toBe("trade-opportunity-publishing");
      expect(action?.saveMutation).toBe(mutation);
      expect(action?.readQuery).toBe(key === "trade.opportunity.runRetentionCleanup" ? "adminOperations.popupLifecycleSummary" : "adminOperations.offers");
    }

    expect(byKey.get("trade.package.feePolicy")).toMatchObject({ ownerRoute: "trade-tiers-eligibility", readQuery: "adminOperations.packageFeePolicies", saveMutation: "adminOperations.updatePackageFeePolicy" });
    expect(byKey.get("trade.package.initialFeeOnCreate")).toMatchObject({ ownerRoute: "trade-tiers-eligibility", saveMutation: "adminOperations.createTradingPackage" });
    expect(byKey.get("trade.deliveryRetry.sharedPolicy")).toMatchObject({ ownerRoute: "trade-retries", readQuery: "adminOperations.deliveryRetryPolicy", saveMutation: "adminOperations.updateDeliveryRetryPolicy" });
    expect(byKey.get("trade.package.feePolicy")?.effectiveTime).toContain("allocation created after effectiveAt");
    expect(feeEditorSource).toContain("api.packageFeeHistory.useQuery");
    expect(feeEditorSource).toContain("api.updatePackageFeePolicy.useMutation");
    expect(feeEditorSource).toContain("activePolicy");
    expect(feeEditorSource).toContain("upcomingPolicy");
    expect(retryEditorSource).toContain("api.deliveryRetryPolicy.useQuery");
    expect(retryEditorSource).toContain("api.updateDeliveryRetryPolicy.useMutation");
    expect(adminAppSource.match(/<AdminPackageFeeEditor /g)).toHaveLength(1);
    expect(adminAppSource.match(/<AdminDeliveryRetryPolicy\/>/g)).toHaveLength(1);
    expect(tierEditorSource).not.toContain('updateRow(index, "maxDeliveryAttempts"');
    expect(operationsPagesSource).not.toContain("adminOperations.updateTradeFeePolicy.useMutation");
    expect(adminAppSource).toContain("initialFeeRateBps:");
  });

  it("assigns generated opportunities and audited closure to their single live route", () => {
    const publish = tradeSettingsOwnershipRegistry.find((entry) => entry.key === "trade.opportunity.publishSingle");
    const publishRoute = tradeRoutes.filter((route) => route.id === "trade-opportunity-publishing");
    expect(publishRoute).toHaveLength(1);
    expect(publishRoute[0]?.target).toBe("opportunity");
    expect(publish).toMatchObject({
      ownerRoute: "trade-opportunity-publishing",
      saveMutation: null,
      readQuery: "adminOperations.offers",
      label: "Retired: publish one opportunity",
      availability: "not-available",
      risk: "locked",
    });
    expect(publish?.explanation).toContain("Manual opportunity creation is retired");
    expect(publish?.explanation).toContain("customer-specific offers are generated by the worker");
    const close = tradeSettingsOwnershipRegistry.find((entry) => entry.key === "trade.opportunity.close");
    expect(close).toMatchObject({
      ownerRoute: "trade-opportunity-publishing",
      saveMutation: "adminOperations.closeOffer",
      readQuery: "adminOperations.offers",
      controlContract: "adminOperations.closeOffer",
      availability: "available",
    });
    expect(close?.auditRequirement).toContain("administrator actor and reason");
    expect(close?.effectiveTime).toContain("future delivery");
  });

  it("shows actionable Worker Health diagnostics without inventing unavailable queue lease fields", () => {
    const workerHealthStart = operationsPagesSource.indexOf("export function AdminWorkerHealth()");
    const workerHealth = operationsPagesSource.slice(workerHealthStart);
    expect(workerHealthStart).toBeGreaterThanOrEqual(0);
    expect(workerHealth).toContain("Last attempt started");
    expect(workerHealth).toContain("Pending backlog");
    expect(workerHealth).toContain("Oldest pending job age since creation");
    expect(workerHealth).toContain("Safe error code");
    expect(workerHealth).toContain("not persisted by this queue");
    expect(workerHealth).toContain("Unavailable");
    expect(workerHealth).toContain("adminOperations.requeueDeadQualificationJob");
    expect(workerHealth).toContain("No generic force-complete action exists.");
    expect(workerHealth).not.toContain("forceComplete");
  });

  it("gives manual payout review one Trade Settings owner and keeps it off finance and settlement routes", () => {
    const payoutRoutes = tradeRoutes.filter((route) => route.id === "trade-manual-payouts");
    expect(payoutRoutes).toHaveLength(1);
    expect(payoutRoutes[0]?.target).toBe("manualPayouts");
    expect(adminNavigationGroups.flatMap((group) => group.items).filter((route) => route.target === "manualPayouts")).toHaveLength(1);
    const payoutAction = tradeSettingsOwnershipRegistry.filter((entry) => entry.key === "trade.manualPayouts.review");
    expect(payoutAction).toHaveLength(1);
    expect(payoutAction[0]).toMatchObject({
      ownerRoute: "trade-manual-payouts",
      readQuery: "adminOperations.payoutRequests",
      saveMutation: "adminOperations.resolvePayoutRequest",
      availability: "available",
    });
    expect(adminAppSource).toContain('section==="manualPayouts"');

    const payoutComponentStart = operationsPagesSource.indexOf("export function AdminManualPayouts()");
    const nextComponentStart = operationsPagesSource.indexOf("function csvCell(value: unknown)", payoutComponentStart);
    expect(payoutComponentStart).toBeGreaterThanOrEqual(0);
    expect(nextComponentStart).toBeGreaterThan(payoutComponentStart);
    const payoutComponent = operationsPagesSource.slice(payoutComponentStart, nextComponentStart);
    expect(payoutComponent).toContain("trpc.adminOperations.payoutRequests.useQuery");
    expect(payoutComponent).toContain("trpc.adminOperations.resolvePayoutRequest.useMutation");

    const transactionReviewStart = operationsPagesSource.indexOf("export function AdminTransactionReview");
    const transactionReview = operationsPagesSource.slice(transactionReviewStart, payoutComponentStart);
    expect(transactionReview).not.toContain("adminOperations.payoutRequests");
    expect(transactionReview).not.toContain("adminOperations.resolvePayoutRequest");
    expect(transactionReview).toContain('focus === "capital" && <section');
    expect(transactionReview).toContain("A capital and wallet-funding queue is not implemented.");
    expect(transactionReview).toContain('focus === "reconciliation"');
    expect(transactionReview).toContain('focus === "ledger"');
  });
});
