import { defineConfig } from "vitest/config";
import path from "path";

const templateRoot = path.resolve(import.meta.dirname);

export default defineConfig({
  root: templateRoot,
  resolve: {
    alias: {
      "@": path.resolve(templateRoot, "client", "src"),
      "@shared": path.resolve(templateRoot, "shared"),
      "@assets": path.resolve(templateRoot, "attached_assets"),
    },
  },
  test: {
    environment: "node",
    include: [
      "server/**/*.test.ts",
      "server/**/*.spec.ts",
      "sweeper/**/*.test.ts",
      "client/src/contexts/theme-policy.test.ts",
      "client/src/notification-sound-*.test.ts",
      "client/src/lib/**/*.test.ts",
      "client/src/i18n/**/*.test.ts",
      "client/src/language-time-preference.contract.test.ts",
      "client/src/admin-navigation.test.ts",
      "client/src/admin-navigation-drawer.contract.test.ts",
      "client/src/command-palette.contract.test.ts",
      "client/src/pwa-mobile.contract.test.ts",
      "client/src/kyc-notification-preferences.contract.test.ts",
      "client/src/customer-portfolio-timeline.contract.test.ts",
      "client/src/deposit-withdrawal-wizard.contract.test.ts",
      "client/src/admin-crypto-desk-payout-queue.contract.test.ts",
      "client/src/price-charts-opportunity-polish.contract.test.ts",
      "client/src/admin-operations-command-center.contract.test.ts",
      "client/src/admin-risk-console.contract.test.ts",
      "client/src/admin-analytics-charts.contract.test.ts",
      "client/src/admin-permissions-matrix.contract.test.ts",
      "client/src/admin-campaign-composer.contract.test.ts",
      "client/src/admin-saved-views.contract.test.ts",
      "client/src/admin-oauth-settings.contract.test.ts",
      "client/src/customer-navigation-consolidation.contract.test.ts",
      "client/src/edit-content.contract.test.ts",
      "client/src/theme-colors.contract.test.ts",
      "client/src/opportunity-*.test.ts",
      "client/src/customer-opportunity-countdown.test.ts",
      "client/src/customer-opportunity-history.test.ts",
      "client/src/popup-delivery-*.test.ts",
      "client/src/trading-policy-patches.test.ts",
      "client/src/trade-settings-*.test.ts",
      "client/src/trade-admin-guide.contract.test.ts",
      "client/src/trading-delivery-policy-*.test.ts",
      "client/src/trading-experience.styles.test.ts",
      "client/src/visibility-aware-polling.test.ts",
      "client/src/refresh-balance-invalidation.test.ts",
      "client/src/customer-bid-pagination.contract.test.ts",
    ],
  },
});
