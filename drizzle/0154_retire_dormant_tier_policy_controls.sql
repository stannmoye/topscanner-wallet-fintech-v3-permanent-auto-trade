-- Owner-approved dead-code removal of dormant Trade settings.
--
-- Every setting below was persisted and validated but never read by any runtime
-- path, so it could never change pop-up or trade behaviour:
--   * the per-tier card close policy,
--   * the per-tier maximum delivery attempts and expanded pop-up display
--     duration columns,
--   * the two retired allocation gates (daily successful-trade ceiling and
--     concurrent active-trade cap) whose values 0152 already neutralised, and
--   * the per-customer opportunity gate table (`customer_opportunity_rules`)
--     that has no router or runtime consumer.
--
-- They are removed at the database level so no stored value can re-introduce a
-- dormant control. The main-migration schema contract no longer requires these
-- columns (scripts/guarded-main-migrate.mjs reconcileTradingPackagePolicySchema).
ALTER TABLE `opportunity_package_policies`
  DROP COLUMN `popupDisplayTargetSeconds`,
  DROP COLUMN `maxDeliveryAttempts`,
  DROP COLUMN `maxSuccessfulTradesPerDay`,
  DROP COLUMN `maxConcurrentActiveTrades`,
  DROP COLUMN `closePolicy`;
--> statement-breakpoint
DROP TABLE IF EXISTS `customer_opportunity_rules`;
