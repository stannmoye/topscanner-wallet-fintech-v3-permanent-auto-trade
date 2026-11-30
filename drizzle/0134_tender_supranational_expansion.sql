-- Tender Bid — supranational feed expansion (UNDP Procurement Notices).
--
-- Adds UNDP Procurement Notices (`procurement-notices.undp.org`) as a third
-- world-wide feed alongside EU TED and the World Bank. It is a single, keyless,
-- server-rendered listing that carries the current notices of ~150 UNDP
-- country/regional offices, so one adapter surfaces tenders from well over a
-- hundred countries at once. It is verified live: the listing answers HTTP 200
-- and exposes the notices table on every request.
--
-- This appends to the supranational group, so the country-source catalogue is
-- unchanged at 51; the full source catalogue goes from 53 to 54.
--
-- Idempotent and additive, so it is safe to replay. Descriptive fields are
-- refreshed on replay, but `enabled`, `configJson`, and the health columns are
-- never overwritten, so an administrator's enable/disable choice and any recorded
-- sync health survive.
INSERT INTO `tender_sources` (`key`, `label`, `countryCode`, `kind`, `adapter`) VALUES
  ('undp', 'UNDP Procurement Notices (supranational)', '', 'private', 'undp')
ON DUPLICATE KEY UPDATE
  `label` = VALUES(`label`),
  `countryCode` = VALUES(`countryCode`),
  `kind` = VALUES(`kind`),
  `adapter` = VALUES(`adapter`);
