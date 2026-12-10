-- Owner-approved simplification of automatic trade allocation.
--
-- The conflicting per-tier gates that silently stopped pop-ups from allocating
-- (daily trade-attempt budget, daily successful-trade ceiling, concurrent active
-- trade cap, previous-settlement requirement, daily reward ceiling and the
-- per-trade reward cap) are no longer read by the allocation engine. They are
-- retired at the database level so no stored value can re-introduce the gate.
--
-- The columns are intentionally retained: the main-migration schema contract
-- (scripts/guarded-main-migrate.mjs reconcileTradingPackagePolicySchema) requires
-- them to exist, so this migration only neutralises their values and defaults.
-- Zero means "no additional limit" for every one of these columns.
ALTER TABLE `opportunity_package_policies`
  ALTER COLUMN `maxTradeAttemptsPerDay` SET DEFAULT 0,
  ALTER COLUMN `maxSuccessfulTradesPerDay` SET DEFAULT 0,
  ALTER COLUMN `maxConcurrentActiveTrades` SET DEFAULT 0,
  ALTER COLUMN `requirePreviousSettlement` SET DEFAULT 0,
  ALTER COLUMN `maxDailyRewardMinor` SET DEFAULT 0,
  ALTER COLUMN `maxRewardPerTradeMinor` SET DEFAULT 0;
--> statement-breakpoint
UPDATE `opportunity_package_policies`
SET
  `maxTradeAttemptsPerDay` = 0,
  `maxSuccessfulTradesPerDay` = 0,
  `maxConcurrentActiveTrades` = 0,
  `requirePreviousSettlement` = 0,
  `maxDailyRewardMinor` = 0,
  `maxRewardPerTradeMinor` = 0
WHERE
  `maxTradeAttemptsPerDay` <> 0
  OR `maxSuccessfulTradesPerDay` <> 0
  OR `maxConcurrentActiveTrades` <> 0
  OR `requirePreviousSettlement` <> 0
  OR `maxDailyRewardMinor` <> 0
  OR `maxRewardPerTradeMinor` <> 0;
--> statement-breakpoint
-- Retire the legacy global wait-for-settlement pause so an outstanding trade can
-- never suppress a future allocation cycle again.
UPDATE `app_settings`
SET `settingValue` = 'false'
WHERE `settingKey` = 'trade.blockOpportunitiesUntilSettled'
  AND `settingValue` <> 'false';
