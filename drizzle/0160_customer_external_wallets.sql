-- Custody-free "link external wallet" schema.
--
-- Additive and idempotent (`CREATE TABLE IF NOT EXISTS`), safe to replay:
--   * `customer_external_wallets`    — a read-only reference to an account the
--     customer controls (BANK / CRYPTO / EWALLET). Nothing here grants custody:
--     no route moves money from a linked wallet and no administrator can
--     withdraw from it. One slot per type per customer is enforced by the
--     unique index.
--   * `external_wallet_audit_events` — append-only audit trail for every link,
--     review (verify / reject / lock / unlock / flag / note) and removal action.
--
-- Both tables are declared in `drizzle/schema.ts` and are required by the
-- installer's worker-schema verification. This file is the canonical,
-- portal-tracked definition; the same idempotent DDL is bridged defensively in
-- `scripts/ensure-worker-runtime-schema.mjs` so hosts that only run the main
-- migration chain still converge before the worker starts.
CREATE TABLE IF NOT EXISTS `customer_external_wallets` (
  `id` int NOT NULL AUTO_INCREMENT,
  `userId` int NOT NULL,
  `walletType` varchar(16) NOT NULL,
  `label` varchar(80) NOT NULL,
  `identifier` varchar(160) NOT NULL,
  `network` varchar(24) NULL,
  `provider` varchar(80) NULL,
  `holderName` varchar(120) NULL,
  `status` varchar(24) NOT NULL DEFAULT 'pending_verification',
  `flagged` tinyint(1) NOT NULL DEFAULT 0,
  `flagReason` varchar(500) NULL,
  `reviewNote` varchar(500) NULL,
  `verifiedAt` timestamp NULL,
  `verifiedBy` int NULL,
  `lockedAt` timestamp NULL,
  `lockedBy` int NULL,
  `rejectedAt` timestamp NULL,
  `rejectedBy` int NULL,
  `removedAt` timestamp NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `customer_external_wallets_user_type` (`userId`, `walletType`),
  KEY `customer_external_wallets_status_idx` (`status`, `id`),
  KEY `customer_external_wallets_user_idx` (`userId`, `id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `external_wallet_audit_events` (
  `id` int NOT NULL AUTO_INCREMENT,
  `walletId` int NULL,
  `userId` int NULL,
  `actorType` varchar(16) NOT NULL,
  `actorId` int NULL,
  `event` varchar(40) NOT NULL,
  `detail` varchar(1000) NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `external_wallet_audit_events_wallet` (`walletId`, `id`),
  KEY `external_wallet_audit_events_event` (`event`, `id`)
) ENGINE=InnoDB;
