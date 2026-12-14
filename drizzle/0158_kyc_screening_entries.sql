-- Owner-directed KYC completion, phase 5: sanctions / PEP screening and risk scoring.
--
-- kyc_screening_entries holds the administrator-imported watchlist rows that the
-- offline matcher (shared/kyc-screening.ts) screens customers against. The lists
-- are ingested from public government sources (US OFAC SDN + Consolidated, EU
-- Consolidated, UK OFSI, UN Consolidated) — all public-domain and freely
-- redistributable — so screening needs no external API, quota or commercial
-- licence, satisfying the "open source / free, no restrictions" requirement.
--
-- The file is idempotent (CREATE TABLE IF NOT EXISTS) so
-- scripts/guarded-main-migrate.mjs reconcileKycScreeningSchema can replay it and a
-- main-migration-only host self-heals the screening engine.
CREATE TABLE IF NOT EXISTS `kyc_screening_entries` (
  `id` int AUTO_INCREMENT NOT NULL,
  `listCode` varchar(80) NOT NULL,
  `name` varchar(255) NOT NULL,
  `dateOfBirth` varchar(16),
  `countryCode` varchar(8),
  `source` varchar(255),
  `enabled` tinyint(1) NOT NULL DEFAULT 1,
  `updatedBy` int,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `kyc_screening_entries_id` PRIMARY KEY(`id`),
  INDEX `kyc_screening_lookup` (`listCode`,`name`)
);
