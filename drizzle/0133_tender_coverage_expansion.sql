-- Tender Bid — Stage 11 country coverage expansion (complete EU/EEA via EU TED).
--
-- Adds the remaining EU member states (Belgium, Italy, Finland, Ireland,
-- Estonia, Latvia, Lithuania, Luxembourg, Malta, Slovenia, Cyprus), the EEA
-- countries (Norway, Iceland, Liechtenstein) and the neighbouring accession
-- partners (North Macedonia, Moldova). Each is served by the shared per-country
-- EU TED adapter (`ted_country`), which reads the official EU feed filtered to
-- that buyer country, and each is verified to return notices for its country.
-- This takes the country-source catalogue from 35 to 51. Together with the two
-- world-wide feeds (EU TED and the World Bank) and the full ISO country map in
-- `server/modules/tender/countries.ts`, the desk surfaces tenders from well over
-- a hundred countries.
--
-- The registry keys differ from the earlier EU/EEA rows removed by
-- `drizzle/0130_tender_source_cleanup.sql`, so no removed row is resurrected.
--
-- Idempotent and additive, so it is safe to replay. Descriptive fields are
-- refreshed on replay, but `enabled`, `configJson`, and the health columns are
-- never overwritten, so an administrator's enable/disable choice and any recorded
-- sync health survive.
INSERT INTO `tender_sources` (`key`, `label`, `countryCode`, `kind`, `adapter`) VALUES
  ('be_ted', 'EU TED (Belgium)', 'BE', 'government', 'ted_country'),
  ('it_ted', 'EU TED (Italy)', 'IT', 'government', 'ted_country'),
  ('fi_ted', 'EU TED (Finland)', 'FI', 'government', 'ted_country'),
  ('ie_ted', 'EU TED (Ireland)', 'IE', 'government', 'ted_country'),
  ('ee_ted', 'EU TED (Estonia)', 'EE', 'government', 'ted_country'),
  ('lv_ted', 'EU TED (Latvia)', 'LV', 'government', 'ted_country'),
  ('lt_ted', 'EU TED (Lithuania)', 'LT', 'government', 'ted_country'),
  ('lu_ted', 'EU TED (Luxembourg)', 'LU', 'government', 'ted_country'),
  ('mt_ted', 'EU TED (Malta)', 'MT', 'government', 'ted_country'),
  ('si_ted', 'EU TED (Slovenia)', 'SI', 'government', 'ted_country'),
  ('cy_ted', 'EU TED (Cyprus)', 'CY', 'government', 'ted_country'),
  ('no_ted', 'EU TED (Norway)', 'NO', 'government', 'ted_country'),
  ('is_ted', 'EU TED (Iceland)', 'IS', 'government', 'ted_country'),
  ('li_ted', 'EU TED (Liechtenstein)', 'LI', 'government', 'ted_country'),
  ('mk_ted', 'EU TED (North Macedonia)', 'MK', 'government', 'ted_country'),
  ('md_ted', 'EU TED (Moldova)', 'MD', 'government', 'ted_country')
ON DUPLICATE KEY UPDATE
  `label` = VALUES(`label`),
  `countryCode` = VALUES(`countryCode`),
  `kind` = VALUES(`kind`),
  `adapter` = VALUES(`adapter`);
