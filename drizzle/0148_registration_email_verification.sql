-- Self-registration email-confirmation gate.
--
-- A customer who registers through the public sign-up page must confirm a secure
-- 6-digit code emailed to them before they can sign in or open the portal. This
-- is deliberately different from accounts created manually in the admin portal,
-- which stay usable immediately.
--
-- `registrationVerified` defaults to 1 so every existing account and every
-- admin-created account is treated as already verified (never locked out). Only a
-- fresh self-registration writes 0, and emailAuth.confirmEmailVerification flips
-- it back to 1 once the emailed code is confirmed.
--
-- Additive and idempotent (MariaDB ADD COLUMN IF NOT EXISTS); safe to replay.
ALTER TABLE `customer_controls`
  ADD COLUMN IF NOT EXISTS `registrationVerified` tinyint(1) NOT NULL DEFAULT 1;
