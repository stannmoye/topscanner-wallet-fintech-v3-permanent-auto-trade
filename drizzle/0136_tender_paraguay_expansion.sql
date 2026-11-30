-- Tender Bid — country expansion (Paraguay, DNCP Contrataciones Abiertas).
--
-- Adds Paraguay as a country source. It reads the DNCP OCDS search API
-- (`https://www.contrataciones.gov.py/datos/api/v3/doc/search/processes`)
-- directly — a keyless, paged endpoint that returns the current published
-- procurement processes with a bounded publication window, so one adapter
-- surfaces Paraguay's live tender catalogue.
--
-- It is verified live: the endpoint answers HTTP 200 and returns a paged OCDS
-- record set (`records[].compiledRelease`) with a documented Swagger contract.
--
-- This appends to the country-source group, so the country-source catalogue
-- goes from 51 to 52; the full source catalogue goes from 54 to 55.
--
-- Idempotent and additive, so it is safe to replay. Descriptive fields are
-- refreshed on replay, but `enabled`, `configJson`, and the health columns are
-- never overwritten, so an administrator's enable/disable choice and any recorded
-- sync health survive.
INSERT INTO `tender_sources` (`key`, `label`, `countryCode`, `kind`, `adapter`) VALUES
  ('py_dncp', 'Contrataciones Abiertas DNCP (Paraguay)', 'PY', 'government', 'paraguay_dncp')
ON DUPLICATE KEY UPDATE
  `label` = VALUES(`label`),
  `countryCode` = VALUES(`countryCode`),
  `kind` = VALUES(`kind`),
  `adapter` = VALUES(`adapter`);
