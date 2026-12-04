-- Keep 30-day customer activity purges bounded as account history grows.
CREATE INDEX IF NOT EXISTS `customer_sessions_retention_idx`
  ON `customer_sessions` (`lastSeenAt`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `customer_notifications_retention_idx`
  ON `customer_notifications` (`createdAt`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `notification_campaign_deliveries_retention_idx`
  ON `notification_campaign_deliveries` (`createdAt`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `device_access_events_retention_idx`
  ON `device_access_events` (`createdAt`);
