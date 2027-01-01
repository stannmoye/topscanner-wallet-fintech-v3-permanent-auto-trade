-- Preserve raw HTML/CSS notice content alongside structured sections.
-- LONGTEXT intentionally has no application-level word-count cap.
-- Additive and idempotent so it is safe to replay: the main migration chain
-- (ensurePrivacyCenterSchema) and the startup privacy repair phase both apply
-- this file, and the tracked portal runner applies it again afterwards.
ALTER TABLE `privacy_policy_versions`
  ADD COLUMN IF NOT EXISTS `htmlContent` LONGTEXT NULL;
