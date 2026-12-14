-- KYC single limit source.
-- Withdrawals are governed by kyc_withdrawal_limits (per KYC level × currency, with
-- per-transaction / daily / monthly ceilings, administrator-editable). The earlier
-- kyc_stage_requirements.transactionLimitMinor column is read by no code path and is
-- removed here so a single limit model governs withdrawals and the two cannot diverge.
ALTER TABLE `kyc_stage_requirements` DROP COLUMN `transactionLimitMinor`;
