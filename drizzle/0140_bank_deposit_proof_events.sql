-- Customer portal — bank-transfer deposit proof-of-payment, audit trail and
-- maker–checker / dispute columns.
--
-- Additive and idempotent (`CREATE TABLE IF NOT EXISTS` and `ADD COLUMN IF NOT
-- EXISTS` are safe to replay):
--   * `bank_deposit_events` — append-only audit trail: every status change,
--     proof upload/removal, second-approval step and customer dispute, with the
--     acting party. Rendered as a timeline in both portals.
--   * extra columns on `bank_transfer_deposits` — proof-of-payment metadata
--     (storage key, file name, MIME, size, SHA-256, upload time), the
--     customer-dispute flag/note/time and the maker–checker second-approval
--     marker.
--
-- The same shape is provisioned defensively at runtime by the memoized
-- `ensureBankDepositSchema()` helper in `server/bankDeposits.ts`, so hosts that
-- only run the guarded main migrations still converge. This file is the
-- canonical, journal-tracked definition.
CREATE TABLE IF NOT EXISTS `bank_deposit_events` (
  `id` int NOT NULL AUTO_INCREMENT,
  `depositId` int NOT NULL,
  `actorType` varchar(16) NOT NULL,
  `actorId` int NULL,
  `event` varchar(40) NOT NULL,
  `detail` varchar(1000) NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `bank_deposit_events_deposit` (`depositId`, `id`)
) ENGINE=InnoDB;

ALTER TABLE `bank_transfer_deposits`
  ADD COLUMN IF NOT EXISTS `proofStorageKey` varchar(320) NULL,
  ADD COLUMN IF NOT EXISTS `proofFileName` varchar(200) NULL,
  ADD COLUMN IF NOT EXISTS `proofMimeType` varchar(120) NULL,
  ADD COLUMN IF NOT EXISTS `proofSizeBytes` bigint NULL,
  ADD COLUMN IF NOT EXISTS `proofSha256` char(64) NULL,
  ADD COLUMN IF NOT EXISTS `proofUploadedAt` timestamp NULL,
  ADD COLUMN IF NOT EXISTS `disputed` tinyint(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `disputeNote` varchar(1000) NULL,
  ADD COLUMN IF NOT EXISTS `disputedAt` timestamp NULL,
  ADD COLUMN IF NOT EXISTS `approvalRequestedBy` int NULL,
  ADD COLUMN IF NOT EXISTS `approvalRequestedAt` timestamp NULL;
