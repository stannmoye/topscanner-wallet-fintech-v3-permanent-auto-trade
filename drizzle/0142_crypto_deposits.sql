-- Crypto deposits (BTC / ETH / USDT) — customer-facing deposit addresses.
--
-- Additive and idempotent (`CREATE TABLE IF NOT EXISTS`), safe to replay:
--   * `crypto_deposit_addresses`          — one permanent, non-expiring deposit
--     address per customer per chain, derived from the platform's watch-only
--     public key (xpub). No private key or seed is stored here.
--   * `crypto_deposit_derivation_counters`— atomic next-index allocation per chain
--     so two concurrent requests can never reuse a derivation index.
--   * `crypto_deposits`                   — every detected on-chain payment, its
--     confirmations and the administrator's manual credit outcome. A detected
--     payment never auto-credits.
--   * `crypto_deposit_audit_events`       — append-only administrator audit trail.
--
-- The same shape is provisioned defensively at runtime by the memoized
-- `ensureCryptoDepositSchema()` helper in `server/cryptoDeposits.ts`, so hosts
-- that only run the guarded main migrations still converge. This file is the
-- canonical, journal-tracked definition.
CREATE TABLE IF NOT EXISTS `crypto_deposit_addresses` (
  `id` int NOT NULL AUTO_INCREMENT,
  `userId` int NOT NULL,
  `chain` varchar(8) NOT NULL,
  `derivationIndex` int NOT NULL,
  `address` varchar(120) NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `crypto_deposit_addresses_user_chain` (`userId`, `chain`),
  UNIQUE KEY `crypto_deposit_addresses_chain_address` (`chain`, `address`),
  KEY `crypto_deposit_addresses_chain_index` (`chain`, `derivationIndex`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `crypto_deposit_derivation_counters` (
  `chain` varchar(8) NOT NULL,
  `nextIndex` int NOT NULL DEFAULT 0,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`chain`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `crypto_deposits` (
  `id` int NOT NULL AUTO_INCREMENT,
  `userId` int NOT NULL,
  `chain` varchar(8) NOT NULL,
  `address` varchar(120) NOT NULL,
  `txHash` varchar(80) NOT NULL,
  `logIndex` int NOT NULL DEFAULT 0,
  `amountMinor` bigint NOT NULL,
  `confirmations` int NOT NULL DEFAULT 0,
  `requiredConfirmations` int NOT NULL DEFAULT 0,
  `blockNumber` bigint NULL,
  `fromAddress` varchar(120) NULL,
  `tokenContract` varchar(80) NULL,
  `status` varchar(16) NOT NULL DEFAULT 'detected',
  `detectedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `confirmedAt` timestamp NULL,
  `creditedAt` timestamp NULL,
  `creditedBy` int NULL,
  `creditedLedgerId` int NULL,
  `creditedUsdMinor` bigint NULL,
  `dismissedAt` timestamp NULL,
  `dismissedBy` int NULL,
  `note` varchar(500) NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `crypto_deposits_chain_tx_log` (`chain`, `txHash`, `logIndex`),
  KEY `crypto_deposits_status_idx` (`status`, `id`),
  KEY `crypto_deposits_user_idx` (`userId`, `id`),
  KEY `crypto_deposits_address_idx` (`chain`, `address`, `id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `crypto_deposit_audit_events` (
  `id` int NOT NULL AUTO_INCREMENT,
  `depositId` int NULL,
  `userId` int NULL,
  `actorType` varchar(16) NOT NULL,
  `actorId` int NULL,
  `event` varchar(40) NOT NULL,
  `detail` varchar(1000) NULL,
  `metadataJson` text NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `crypto_deposit_audit_events_deposit` (`depositId`, `id`),
  KEY `crypto_deposit_audit_events_event` (`event`, `id`)
) ENGINE=InnoDB;
