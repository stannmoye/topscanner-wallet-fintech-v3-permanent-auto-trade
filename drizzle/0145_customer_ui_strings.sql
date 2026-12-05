-- Administrator "Edit Content → Customer UI" string catalogue.
--
-- The customer portal reports a bounded, de-identified set of the static strings
-- each page renders (numbers, e-mail addresses, URLs and currency values are
-- filtered out) so the administrator editor can list the exact strings on a page
-- and target one precisely instead of guessing a substring. No customer identity,
-- balance or other personal data is stored.
--
-- Additive and idempotent (`CREATE TABLE IF NOT EXISTS`), safe to replay. The
-- same shape is provisioned defensively at runtime by the memoized
-- `ensureCustomerUiStringsSchema()` helper in `server/customerUiStrings.ts`, so
-- hosts that only run the guarded main migrations still converge.
CREATE TABLE IF NOT EXISTS `customer_ui_strings` (
  `id` int NOT NULL AUTO_INCREMENT,
  `section` varchar(64) NOT NULL,
  `stringText` varchar(120) NOT NULL,
  `seenCount` int NOT NULL DEFAULT 1,
  `firstSeenAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `lastSeenAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `customer_ui_strings_section_text` (`section`, `stringText`)
) ENGINE=InnoDB;
