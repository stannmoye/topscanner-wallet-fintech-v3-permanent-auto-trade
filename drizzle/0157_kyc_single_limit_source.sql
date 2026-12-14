-- KYC single limit source.
-- Withdrawals are governed by kyc_withdrawal_limits (per KYC level × currency, with
-- per-transaction / daily / monthly ceilings, administrator-editable). The earlier
-- kyc_stage_requirements.transactionLimitMinor column is read by no code path and is
-- removed here so a single limit model governs withdrawals and the two cannot diverge.
--
-- Replay-safe: the column is dropped only when it still exists, so the file can be
-- re-applied by scripts/guarded-main-migrate.mjs without failing on a host that has
-- already migrated (matching the additive/idempotent discipline of the sibling KYC
-- migrations 0155/0156).
SET @kyc_drop_limit_column := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE() AND table_name = 'kyc_stage_requirements' AND column_name = 'transactionLimitMinor'
);
SET @kyc_drop_limit_statement := IF(@kyc_drop_limit_column > 0,
  'ALTER TABLE `kyc_stage_requirements` DROP COLUMN `transactionLimitMinor`',
  'SELECT 1');
PREPARE kyc_drop_limit_stmt FROM @kyc_drop_limit_statement;
EXECUTE kyc_drop_limit_stmt;
DEALLOCATE PREPARE kyc_drop_limit_stmt;
