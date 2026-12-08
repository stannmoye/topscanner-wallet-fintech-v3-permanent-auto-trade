-- Customer Google / Microsoft sign-in identity links (Stage O2).
--
-- Maps a provider's stable subject identifier (`sub`) to the owning customer
-- account, so a social sign-in resolves to a single account instead of creating
-- a duplicate alongside an existing email/password account. A link is only ever
-- written after the provider asserts the identity, and an existing account is
-- only linked when the provider reports the email as verified.
--
-- Additive and idempotent (`CREATE TABLE IF NOT EXISTS`), safe to replay.
CREATE TABLE IF NOT EXISTS `customer_social_identities` (
  `id` int NOT NULL AUTO_INCREMENT,
  `userId` int NOT NULL,
  `provider` enum('google','microsoft') NOT NULL,
  `subject` varchar(255) NOT NULL,
  `email` varchar(320) DEFAULT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `customer_social_identity_provider_subject_idx` (`provider`, `subject`),
  KEY `customer_social_identity_user_idx` (`userId`)
) ENGINE=InnoDB;
