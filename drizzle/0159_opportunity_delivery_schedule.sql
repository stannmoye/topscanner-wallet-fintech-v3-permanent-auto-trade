-- Owner-directed opportunity delivery scheduling at scale.
--
-- The 30-second trading worker claims customers round-robin (<=250 per tick). At
-- a million customers a full pass cannot finish inside a day, so per-customer
-- daily quotas cannot be honoured by the sweep alone. This table materialises,
-- per customer per UTC day, the random times at which that customer's
-- opportunities are due. The administrator "automatic wizard generator" seeds
-- the day's rows; a due-now worker claims the rows whose scheduledAt has arrived
-- and runs the existing (unchanged) generation path for that customer.
--
-- The existing per-customer serialisation gate still decides whether a slot may
-- be generated, so a slot whose customer already has an open opportunity or an
-- unsettled trade is deferred to a later time rather than duplicated. The worker
-- never changes a debit, credit, hold, fee, principal or return; it only decides
-- when the already-audited generation path is invoked.
--
-- Additive and idempotent (CREATE TABLE IF NOT EXISTS) so
-- scripts/guarded-main-migrate.mjs can replay it on a host that booted with a
-- partially applied journal, and so the mining/worker runtime bridge can create
-- it before any worker starts.
CREATE TABLE IF NOT EXISTS `opportunity_delivery_schedule` (
  `id` bigint unsigned AUTO_INCREMENT NOT NULL,
  `userId` int NOT NULL,
  `dayKey` varchar(10) NOT NULL,
  `slotIndex` int NOT NULL,
  `scheduledAt` timestamp NOT NULL,
  `status` enum('pending','processing','delivered','cancelled') NOT NULL DEFAULT 'pending',
  `attempts` int NOT NULL DEFAULT 0,
  `lastReason` varchar(64),
  `lockedUntil` timestamp NULL,
  `deliveredAt` timestamp NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `opportunity_delivery_schedule_id` PRIMARY KEY(`id`),
  CONSTRAINT `opportunity_delivery_schedule_user_day_slot_uq` UNIQUE(`userId`,`dayKey`,`slotIndex`),
  INDEX `opportunity_delivery_schedule_due_idx` (`status`,`scheduledAt`,`id`),
  INDEX `opportunity_delivery_schedule_day_status_idx` (`dayKey`,`status`)
);
