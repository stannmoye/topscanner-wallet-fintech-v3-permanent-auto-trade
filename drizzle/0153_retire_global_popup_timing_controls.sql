-- Owner-approved simplification of the global Trade timing controls.
--
-- The seven global pop-up delivery settings below were persisted and validated
-- but never consumed by any runtime path. Per-tier package policy owns the
-- pop-up display, gap, pre-alert, jitter, hourly-ceiling and next-formula delay
-- values, and the inter-trade cooldown was likewise unread. They are retired at
-- the database level so no stored value can re-introduce a dormant control.
--
-- Only the three consumed global timing settings remain editable:
--   trade.settlementDelaySeconds, trade.creditDelaySeconds,
--   market.refreshIntervalMinutes.
DELETE FROM `app_settings`
WHERE `settingKey` IN (
  'trade.interTradeCooldownSeconds',
  'opportunity.nextPopupFormulaDelaySeconds',
  'opportunity.popup.minGapSeconds',
  'opportunity.popup.displaySeconds',
  'opportunity.popup.preAlertSeconds',
  'opportunity.popup.jitterSeconds',
  'opportunity.popup.maxPerHour'
);
