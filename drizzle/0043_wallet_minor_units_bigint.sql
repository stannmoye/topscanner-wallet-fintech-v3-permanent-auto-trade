-- Currency minor-unit values can exceed the signed 32-bit INT range (for example, 10,000 USDT at scale 6).
-- Widen storage without changing existing values, defaults, signedness, or nullability.
--
-- Two historical targets are intentionally omitted because the authoritative main
-- migration chain retires them before this portal file runs:
--   * customer_opportunity_rules.maxDailyAllocationMinor — the whole table is dropped
--     by 0154_retire_dormant_tier_policy_controls.sql.
--   * kyc_stage_requirements.transactionLimitMinor — the column is dropped by
--     0157_kyc_single_limit_source.sql; withdrawal limits now live in
--     kyc_withdrawal_limits.
-- Widening either one would either fail (ER_NO_SUCH_TABLE / ER_BAD_FIELD_ERROR) or
-- reintroduce a retired object, so both obsolete ALTERs are removed. Every remaining
-- statement widens a live wallet, balance, ledger, stake or transaction column.
ALTER TABLE customer_balances
  MODIFY COLUMN availableMinor BIGINT NOT NULL DEFAULT 0,
  MODIFY COLUMN lockedMinor BIGINT NOT NULL DEFAULT 0,
  MODIFY COLUMN promotionalMinor BIGINT NOT NULL DEFAULT 0,
  MODIFY COLUMN earnedMinor BIGINT NOT NULL DEFAULT 0;

ALTER TABLE balance_ledger
  MODIFY COLUMN amountMinor BIGINT NOT NULL;

ALTER TABLE customer_controls
  MODIFY COLUMN autoTradeAmountMinor BIGINT NOT NULL DEFAULT 10000,
  MODIFY COLUMN dailyTradeLimitMinor BIGINT NOT NULL DEFAULT 2500000;

ALTER TABLE missed_opportunities
  MODIFY COLUMN amountMinor BIGINT NOT NULL,
  MODIFY COLUMN potentialRewardMinor BIGINT NOT NULL;

ALTER TABLE opportunity_offers
  MODIFY COLUMN minimumMinor BIGINT NOT NULL;

ALTER TABLE opportunity_popup_events
  MODIFY COLUMN minimumMinor BIGINT NOT NULL,
  MODIFY COLUMN balanceAvailableMinor BIGINT NOT NULL DEFAULT 0;

ALTER TABLE stake_events
  MODIFY COLUMN amountMinor BIGINT NOT NULL DEFAULT 0;

ALTER TABLE stake_positions
  MODIFY COLUMN principalMinor BIGINT NOT NULL,
  MODIFY COLUMN rewardMinor BIGINT NOT NULL DEFAULT 0;

ALTER TABLE stake_products
  MODIFY COLUMN minMinor BIGINT NOT NULL,
  MODIFY COLUMN maxMinor BIGINT NOT NULL;

ALTER TABLE stake_rewards
  MODIFY COLUMN amountMinor BIGINT NOT NULL;

ALTER TABLE stake_transactions
  MODIFY COLUMN amountMinor BIGINT NOT NULL;

ALTER TABLE trade_positions
  MODIFY COLUMN principalMinor BIGINT NOT NULL,
  MODIFY COLUMN expectedRewardMinor BIGINT NOT NULL;

ALTER TABLE transaction_console_events
  MODIFY COLUMN amountMinor BIGINT NULL;
