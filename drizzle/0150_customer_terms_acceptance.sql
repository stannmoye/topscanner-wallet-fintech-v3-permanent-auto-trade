-- First-login Terms & Conditions gate.
--
-- A customer is greeted with a full-page Terms & Conditions screen on their
-- first sign-in and must actively accept it before the customer main portal
-- opens. The acceptance is recorded once per Terms version, so the gate appears
-- on the first login and never again for that version on later logins.
--
-- `termsAcceptedVersion` starts as '' (nothing accepted) for every account, so
-- both existing and new customers accept once. `termsAcceptedAt` stores when.
-- `termsDeclinedAt` records the last time a customer chose "No, I do not agree"
-- (a decline never unlocks the portal). Additive and idempotent
-- (MariaDB ADD COLUMN IF NOT EXISTS); safe to replay.
ALTER TABLE `customer_controls`
  ADD COLUMN IF NOT EXISTS `termsAcceptedVersion` varchar(40) NOT NULL DEFAULT '';
ALTER TABLE `customer_controls`
  ADD COLUMN IF NOT EXISTS `termsAcceptedAt` timestamp NULL;
ALTER TABLE `customer_controls`
  ADD COLUMN IF NOT EXISTS `termsDeclinedAt` timestamp NULL;
