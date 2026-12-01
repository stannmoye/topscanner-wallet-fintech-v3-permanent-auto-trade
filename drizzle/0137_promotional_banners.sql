-- Customer portal — rotating promotional banners.
--
-- Stores the admin-managed banner adverts that rotate in the customer rail
-- (the space directly below the account navigation and above the workspace
-- tools). The rotation policy — enabled, pool size and interval — lives in the
-- `customer.promotionalBanners` app setting, so this migration only owns the
-- banner records themselves.
--
-- Idempotent and additive: `CREATE TABLE IF NOT EXISTS` is safe to replay, and
-- the two starter banners are upserted on their fixed ids so a replay only
-- refreshes their descriptive copy. Render the promo imagery from the hosted
-- assets under /promotional so the rail shows a live example before any
-- administrator uploads their own artwork.
CREATE TABLE IF NOT EXISTS `promotional_banners` (
  `id` int AUTO_INCREMENT NOT NULL,
  `title` varchar(160) NOT NULL,
  `description` text NOT NULL,
  `imageUrl` longtext NOT NULL,
  `linkUrl` varchar(500) NOT NULL DEFAULT '',
  `ctaLabel` varchar(60) NOT NULL DEFAULT '',
  `displayOrder` int NOT NULL DEFAULT 0,
  `isActive` boolean NOT NULL DEFAULT true,
  `createdBy` int,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `promotional_banners_id` PRIMARY KEY(`id`)
);

INSERT INTO `promotional_banners`
  (`id`, `title`, `description`, `imageUrl`, `linkUrl`, `ctaLabel`, `displayOrder`, `isActive`)
VALUES
  (1, 'Mining rewards are live', 'Start a crypto-mining contract and watch your daily rewards accrue in real time.', '/promotional/mining-rewards.jpg', '/customer', 'Explore mining', 1, true),
  (2, 'Welcome bonus for new wallets', 'Fund any wallet this month and unlock a special onboarding bonus on your first qualifying trade.', '/promotional/welcome-bonus.jpg', '/customer', 'Claim bonus', 2, true)
ON DUPLICATE KEY UPDATE
  `title` = VALUES(`title`),
  `description` = VALUES(`description`),
  `imageUrl` = VALUES(`imageUrl`),
  `linkUrl` = VALUES(`linkUrl`),
  `ctaLabel` = VALUES(`ctaLabel`),
  `displayOrder` = VALUES(`displayOrder`);
