import { describe, expect, it } from "vitest";
import * as adminNavigation from "./admin-navigation";
import { adminNavigationGroups, adminPrimaryNavigationGroups, adminSecondaryNavigationGroups, adminSecondaryNavigationGroupIds, adminOverviewNavigationGroups, adminHeaderNavigationGroups } from "./admin-navigation";
import { tradeSettingsOwnershipRegistry } from "./trade-settings-ownership";

describe("Trading administrator navigation", () => {
  const group = (id: string) => adminNavigationGroups.find((item) => item.id === id);

  it("keeps all Trading destinations in one clearly named Trade Settings group", () => {
    const tradeGroup = group("trade-settings");
    expect(tradeGroup?.label).toBe("Trade Settings");
    expect(tradeGroup?.items.map((item) => item.label)).toEqual([
      "Trading Overview",
      "Package Configuration",
      "Tiers & Eligibility",
      "Per-tier Daily Delivery Caps",
      "Per-tier Offer Rules & Capital Limits",
      "Opportunity Generation & Management",
      "Per-tier Delivery Schedule",
      "Global Trade Timing & Settlement",
      "Post-completion Display Delay",
      "Per-tier Company Rotation Rules",
      "Company Catalogue",
      "Capital & Wallet Funding Rules",
      "Fees & Earnings Limits",
      "Retries & Carry-Forward",
      "Active & Pending Opportunities",
      "Opportunity Usage Reset",
      "Manual Payouts",
      "Settlement & Reconciliation",
      "Trading History",
      "Audit & Policy History",
      "Trade Settings Guide",
    ]);
    expect(adminNavigationGroups.filter((item) => item.id.startsWith("trade-"))).toHaveLength(1);
    expect(adminNavigationGroups.some((item) => ["trade-setup", "trade-offers", "trade-results", "trade-monitoring", "trade-history"].includes(item.id))).toBe(false);
  });

  it("gives Worker Health & Recovery its own dedicated main menu, separate from Trade Settings", () => {
    const workerGroup = group("worker-health");
    expect(workerGroup?.label).toBe("Worker Health & Recovery");
    expect(workerGroup?.items.map((item) => item.id)).toEqual(["trade-worker-health"]);
    expect(workerGroup?.items[0]?.target).toBe("tradeWorkerHealth");
    const tradeItems = adminNavigationGroups.find((item) => item.id === "trade-settings")?.items ?? [];
    expect(tradeItems.some((item) => item.id === "trade-worker-health")).toBe(false);
    const guideIndex = tradeItems.findIndex((item) => item.id === "trade-admin-guide");
    expect(guideIndex).toBe(tradeItems.length - 1);
    expect(tradeItems[guideIndex]?.target).toBe("tradeAdminGuide");
  });

  it("routes each Trade Settings submenu to its single intended screen", () => {
    expect(group("trade-settings")?.items.map((item) => item.target)).toEqual([
      "tradeSystemOverview", "tradePackageConfiguration", "packages", "packages", "packages", "opportunity", "packages",
      "tradeDurationRules", "tradeCustomerDisplay", "packages", "companyCatalogue",
      "transactionReview", "transactionReview", "tradeRetryPolicy", "deliveryMonitor", "tradeOpportunityReset",
      "manualPayouts", "transactionReview", "tradeHistory", "audit", "tradeAdminGuide",
    ]);
    expect(group("trade-settings")?.items.find((item) => item.id === "trade-package-configuration")?.target).toBe("tradePackageConfiguration");
    expect(group("trade-settings")?.items.find((item) => item.id === "trade-company-rotation")?.focus).toBe("rotation");
    expect(group("trade-settings")?.items.find((item) => item.id === "trade-company-catalogue")?.target).toBe("companyCatalogue");
    const payoutOwner = group("trade-settings")?.items.find((item) => item.id === "trade-manual-payouts");
    expect(payoutOwner?.target).toBe("manualPayouts");
    expect(adminNavigationGroups.flatMap((item) => item.items).filter((item) => item.target === "manualPayouts")).toHaveLength(1);
    expect(group("trade-settings")?.items.find((item) => item.id === "trade-settlement")?.target).toBe("transactionReview");
    expect(group("trade-settings")?.items.find((item) => item.id === "trade-settlement")?.focus).toBe("reconciliation");
    expect(group("trade-settings")?.items.find((item) => item.id === "trade-history")?.target).toBe("tradeHistory");
    expect(group("trade-settings")?.items.find((item) => item.id === "trade-history")?.focus).toBeUndefined();
    expect(adminNavigationGroups.flatMap((item) => item.items).filter((item) => item.target === "tradeHistory")).toHaveLength(1);
    expect(adminNavigationGroups.flatMap((item) => item.items).find((item) => item.id === "wallet-ledger")?.focus).toBe("ledger");
    expect(group("trade-settings")?.items.find((item) => item.id === "trade-capital-funding")?.detail).toMatch(/unavailable; read-only/i);
  });

  it("gives each right-drawer function its own dedicated menu and keeps every submenu entry there", () => {
    expect(adminSecondaryNavigationGroups.map((item) => item.id)).toEqual([...adminSecondaryNavigationGroupIds]);
    expect(adminSecondaryNavigationGroups.map((item) => item.label)).toEqual([
      "Verification & Risk",
      "Email & SMTP",
      "WhatsApp",
      "Support Tickets",
      "Notifications & Announcements",
      "Messaging & Templates",
      "Signup & Onboarding",
      "Security & Policies",
      "General Settings",
      "Alert Sounds",
      "Branding & Identity",
      "Banners & Promotions",
      "Integrations",
      "Governance & Reports",
    ]);
    expect(adminPrimaryNavigationGroups.some((item) => adminSecondaryNavigationGroupIds.includes(item.id as typeof adminSecondaryNavigationGroupIds[number]))).toBe(false);
    expect(adminSecondaryNavigationGroups.flatMap((group) => group.items).map((item) => item.label)).toContain("Support Tickets");
    expect(adminSecondaryNavigationGroups.flatMap((group) => group.items).map((item) => item.label)).toContain("Reports & Exports");
  });

  it("splits the old Platform Configuration catch-all into dedicated single-function menus", () => {
    expect(adminNavigationGroups.some((item) => item.id === "platform-configuration")).toBe(false);
    const dedicated = ["signup-onboarding", "security", "general-settings", "alert-sounds", "branding", "banners-promotions"];
    for (const id of dedicated) {
      expect([...adminSecondaryNavigationGroupIds]).toContain(id);
      expect(group(id)?.items).toHaveLength(1);
    }
    expect(adminPrimaryNavigationGroups.some((item) => item.id === "platform-configuration")).toBe(false);
  });

  it("keeps one owner per right-drawer target so no two menus offer the same screen", () => {
    const secondaryItems = adminSecondaryNavigationGroups.flatMap((group) => group.items);
    const targetCounts = new Map<string, number>();
    for (const item of secondaryItems) targetCounts.set(item.target, (targetCounts.get(item.target) ?? 0) + 1);
    for (const [target, count] of targetCounts) {
      expect(count, `${target} must have exactly one right-drawer menu`).toBe(1);
    }
    const ids = secondaryItems.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps all customer-portal theming in the single left Theme Colors menu", () => {
    const themeGroup = group("theme-colors");
    expect(themeGroup?.items.map((item) => item.target)).toEqual(["themeColors", "appearance"]);
    // The right drawer must not offer a second theme menu that duplicates it.
    expect(adminSecondaryNavigationGroups.flatMap((group) => group.items).some((item) => item.target === "appearance")).toBe(false);
    expect(adminPrimaryNavigationGroups.some((group) => group.id === "theme-colors")).toBe(true);
  });

  it("exposes the API key manager under Tender Bid and keeps provider health under Integrations", () => {
    const tenderApi = group("tender-bid")?.items.find((item) => item.id === "tender-api-keys");
    expect(tenderApi?.target).toBe("apis");
    expect(tenderApi?.label).toBe("Tender API Keys");
    expect(group("integrations")?.items.some((item) => item.target === "apis")).toBe(false);
  });

  it("does not expose quick-create shortcuts in the secondary drawer registry", () => {
    const secondaryLabels = adminSecondaryNavigationGroups.flatMap((group) => group.items).map((item) => item.label);
    expect(secondaryLabels).not.toEqual(expect.arrayContaining(["Add Customer", "Credit Adjustment", "Debit Adjustment", "Create Offer", "Compose Email"]));
  });

  it("does not expose the ambiguous single-match navigation lookup", () => {
    expect(Object.keys(adminNavigation)).not.toContain("getAdminNavigationItem");
  });

  it("makes Banners & Promotions the single owner for every customer-rail banner", () => {
    const matches = adminNavigationGroups.flatMap((item) => item.items).filter((item) => item.target === "promotionalBanners");
    expect(matches).toHaveLength(1);
    expect(matches[0]?.label).toBe("Banners & Promotions");
    expect(group("banners-promotions")?.items.map((item) => item.id)).toEqual(["promotional-banners"]);
    expect(adminSecondaryNavigationGroups.flatMap((item) => item.items).map((item) => item.target)).toContain("promotionalBanners");
    // The bonus-programme menu owns codes, budgets and limits only — never the banner policy.
    const bonusItem = group("bonuses")?.items.find((item) => item.id === "bonus-programme");
    expect(bonusItem?.label).toBe("Bonus Programme");
    expect(bonusItem?.detail).toMatch(/banner itself lives in Banners & Promotions/i);
    expect(bonusItem?.detail).not.toMatch(/banner policy/i);
    expect(bonusItem?.children?.some((child) => /banner/i.test(child.label))).toBe(false);
    expect(matches[0]?.children?.some((child) => /bonus/i.test(child.label))).toBe(true);
  });

  it("keeps SMTP configuration and email sending in two non-overlapping menus", () => {
    const emailGroup = group("email-smtp");
    expect(emailGroup?.items.map((item) => item.target)).toEqual(["smtpCenter", "emailCenter"]);
    const settings = emailGroup?.items.find((item) => item.target === "smtpCenter");
    const sending = emailGroup?.items.find((item) => item.target === "emailCenter");
    // Config only: the settings menu must not advertise a composer.
    expect(settings?.detail).toMatch(/transport only/i);
    expect(settings?.detail).not.toMatch(/composer/i);
    // Sending menu owns composing.
    expect(sending?.detail).toMatch(/single composer and sender/i);
    expect(sending?.children?.map((child) => child.label)).toEqual(["Transport readiness", "Compose & send", "Saved templates"]);
  });

  it("gives each registered control exactly one existing owner route", () => {
    const surfaced = [...adminPrimaryNavigationGroups, ...adminOverviewNavigationGroups, ...adminHeaderNavigationGroups];
    const routes = new Set(surfaced.flatMap((item) => item.items.map((route) => route.id)));
    const keys = tradeSettingsOwnershipRegistry.map((entry) => entry.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const entry of tradeSettingsOwnershipRegistry) {
      expect(routes.has(entry.ownerRoute), `${entry.key} owner route ${entry.ownerRoute}`).toBe(true);
      expect(entry.readQuery.length).toBeGreaterThan(0);
      expect(entry.auditRequirement.length).toBeGreaterThan(0);
      expect(entry.customerImpact.length).toBeGreaterThan(0);
      if (entry.availability === "locked") expect(entry.saveMutation).toBeNull();
    }
  });
});
