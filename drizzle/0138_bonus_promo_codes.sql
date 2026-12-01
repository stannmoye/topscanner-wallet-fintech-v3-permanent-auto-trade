-- Customer portal — bonus campaigns and promo-code redemptions.
--
-- Administrators mint bonus campaigns (professional promo codes) from the admin
-- portal; customers redeem them on the banner area of the customer rail. A
-- campaign is either usable by every customer (`redemptionScope = 'universal'`)
-- or exactly once (`redemptionScope = 'single_use'`), grants a fixed credit
-- amount or a capped percentage of an administrator-defined base, and may carry
-- a start/expiry window.
--
-- Idempotent and additive: `CREATE TABLE IF NOT EXISTS` is safe to replay. Two
-- example campaigns are seeded on fixed ids and kept INACTIVE so an accidental
-- replay can never mint a live redeemable code before an administrator reviews
-- and enables them.
CREATE TABLE IF NOT EXISTS `bonus_campaigns` (
  `id` int AUTO_INCREMENT NOT NULL,
  `code` varchar(40) NOT NULL,
  `name` varchar(160) NOT NULL,
  `description` text NOT NULL,
  `bonusType` varchar(40) NOT NULL,
  `redemptionScope` varchar(20) NOT NULL,
  `valueType` varchar(20) NOT NULL,
  `currency` varchar(12) NOT NULL DEFAULT 'USD',
  `valueMinor` bigint,
  `valuePercentBps` int,
  `percentageBaseMinor` bigint,
  `maxCreditMinor` bigint,
  `creditBucket` varchar(20) NOT NULL DEFAULT 'promotional',
  `minBalanceMinor` bigint,
  `perCustomerLimit` int NOT NULL DEFAULT 1,
  `maxRedemptions` int,
  `usedCount` int NOT NULL DEFAULT 0,
  `startsAt` timestamp NULL,
  `expiresAt` timestamp NULL,
  `isActive` boolean NOT NULL DEFAULT true,
  `bannerText` varchar(300) NOT NULL DEFAULT '',
  `batchId` varchar(40),
  `batchLabel` varchar(120),
  `createdBy` int,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `bonus_campaigns_id` PRIMARY KEY(`id`),
  CONSTRAINT `bonus_campaigns_code_unique` UNIQUE(`code`)
);

CREATE TABLE IF NOT EXISTS `bonus_redemptions` (
  `id` int AUTO_INCREMENT NOT NULL,
  `campaignId` int NOT NULL,
  `code` varchar(40) NOT NULL,
  `userId` int NOT NULL,
  `currency` varchar(12) NOT NULL,
  `creditedMinor` bigint NOT NULL,
  `valueType` varchar(20) NOT NULL,
  `creditBucket` varchar(20) NOT NULL,
  `ledgerId` int,
  `idempotencyKey` varchar(160) NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `bonus_redemptions_id` PRIMARY KEY(`id`),
  CONSTRAINT `bonus_redemptions_idempotency_unique` UNIQUE(`idempotencyKey`)
);

INSERT INTO `bonus_campaigns`
  (`id`, `code`, `name`, `description`, `bonusType`, `redemptionScope`, `valueType`, `currency`, `valueMinor`,
   `perCustomerLimit`, `maxRedemptions`, `isActive`, `bannerText`)
VALUES
  (1, 'HELLO-NEW-2026', 'New customer welcome bonus', 'A one-time welcome credit for newly funded customers. Review and enable before use.', 'welcome', 'universal', 'credit', 'USD', 2500, 1, 500, false, 'Welcome aboard — claim your onboarding bonus'),
  (2, 'FLASH-DROP-100', 'Limited flash drop', 'A limited-quantity flash drop that is claimed only once. Review and enable before use.', 'flash_drop', 'single_use', 'credit', 'USD', 1000, 1, 1, false, 'Flash drop — first customer to claim wins')
ON DUPLICATE KEY UPDATE
  `name` = VALUES(`name`),
  `description` = VALUES(`description`),
  `bonusType` = VALUES(`bonusType`),
  `redemptionScope` = VALUES(`redemptionScope`),
  `valueType` = VALUES(`valueType`),
  `currency` = VALUES(`currency`),
  `valueMinor` = VALUES(`valueMinor`),
  `perCustomerLimit` = VALUES(`perCustomerLimit`),
  `maxRedemptions` = VALUES(`maxRedemptions`),
  `bannerText` = VALUES(`bannerText`);
