-- Customer portal — bank-transfer deposits (USD / EUR / GBP).
--
-- Customers fund their wallets by domestic or international bank transfer. The
-- platform never touches a card network or a third-party payment provider: the
-- customer sends money from their own bank account to the platform's receiving
-- account, quoting a unique deposit reference that is auto-generated per
-- customer and per currency.
--
-- Three tables, all additive and idempotent (`CREATE TABLE IF NOT EXISTS` is
-- safe to replay):
--   * `bank_deposit_references`        — one live reference per (customer, currency)
--   * `bank_deposit_reference_history` — append-only rotation audit trail
--   * `bank_transfer_deposits`         — the reconciliation record; funds move
--                                        only through the ledger when an
--                                        administrator confirms the transfer
--
-- The same tables are provisioned defensively at runtime by the memoized
-- `ensureBankDepositSchema()` helper in `server/bankDeposits.ts`, so hosts that
-- only run the guarded main migrations still get them. This file is the
-- canonical, journal-tracked definition.
CREATE TABLE IF NOT EXISTS `bank_deposit_references` (
  `userId` int NOT NULL,
  `currency` varchar(8) NOT NULL,
  `reference` varchar(64) NOT NULL,
  `rotatedCount` int NOT NULL DEFAULT 0,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`userId`, `currency`),
  UNIQUE KEY `bank_deposit_references_reference` (`reference`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `bank_deposit_reference_history` (
  `id` int NOT NULL AUTO_INCREMENT,
  `userId` int NOT NULL,
  `currency` varchar(8) NOT NULL,
  `reference` varchar(64) NOT NULL,
  `reason` varchar(32) NOT NULL DEFAULT 'generated',
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `bank_deposit_reference_history_user` (`userId`, `id`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `bank_transfer_deposits` (
  `id` int NOT NULL AUTO_INCREMENT,
  `userId` int NOT NULL,
  `depositReference` varchar(64) NOT NULL,
  `idempotencyKey` varchar(160) NOT NULL,
  `currency` varchar(8) NOT NULL,
  `amountMinor` bigint NOT NULL,
  `senderName` varchar(160) NULL,
  `customerReference` varchar(120) NOT NULL,
  `proofNote` varchar(500) NULL,
  `status` varchar(24) NOT NULL DEFAULT 'submitted',
  `externalReference` varchar(160) NULL,
  `resolutionNote` varchar(1000) NULL,
  `resolvedBy` int NULL,
  `resolvedAt` timestamp NULL,
  `ledgerId` int NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `bank_transfer_deposits_ref` (`depositReference`),
  UNIQUE KEY `bank_transfer_deposits_idem` (`idempotencyKey`),
  KEY `bank_transfer_deposits_user` (`userId`, `id`),
  KEY `bank_transfer_deposits_status` (`status`, `id`)
) ENGINE=InnoDB;
