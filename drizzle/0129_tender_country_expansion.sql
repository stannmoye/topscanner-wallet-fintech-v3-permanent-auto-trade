-- Tender Bid — Stage 9 country expansion (EU/EEA via EU TED).
--
-- Two changes, both forward-only and additive:
--
--  1. The five EU sources whose own national portals expose no usable machine
--     API (Belgium e-Notification, Finland HILMA, Ireland eTenders, Italy ANAC,
--     Norway Doffin) are moved onto the shared per-country EU TED adapter
--     (`ted_country`), which reads the same official EU feed filtered to that
--     buyer country. Their registry keys and country codes are unchanged, so an
--     administrator's enable/disable choice and recorded health survive.
--  2. Ten further EU/EEA countries are added, each also served by `ted_country`
--     (Austria, Sweden, Portugal, Greece, Czechia, Slovakia, Hungary, Romania,
--     Bulgaria, Croatia), taking the catalogue to 60 country sources.
--
-- Idempotent and additive, so it is safe to replay. Descriptive fields are
-- refreshed on replay, but `enabled`, `configJson`, and the health columns are
-- never overwritten, so an administrator's enable/disable choice and any recorded
-- sync health survive.
INSERT INTO `tender_sources` (`key`, `label`, `countryCode`, `kind`, `adapter`) VALUES
  ('be_enotification', 'EU TED (Belgium)', 'BE', 'government', 'ted_country'),
  ('it_anac', 'EU TED (Italy)', 'IT', 'government', 'ted_country'),
  ('fi_hilma', 'EU TED (Finland)', 'FI', 'government', 'ted_country'),
  ('ie_etenders', 'EU TED (Ireland)', 'IE', 'government', 'ted_country'),
  ('no_doffin', 'EU TED (Norway)', 'NO', 'government', 'ted_country'),
  ('at_ted', 'EU TED (Austria)', 'AT', 'government', 'ted_country'),
  ('se_ted', 'EU TED (Sweden)', 'SE', 'government', 'ted_country'),
  ('pt_ted', 'EU TED (Portugal)', 'PT', 'government', 'ted_country'),
  ('gr_ted', 'EU TED (Greece)', 'GR', 'government', 'ted_country'),
  ('cz_ted', 'EU TED (Czechia)', 'CZ', 'government', 'ted_country'),
  ('sk_ted', 'EU TED (Slovakia)', 'SK', 'government', 'ted_country'),
  ('hu_ted', 'EU TED (Hungary)', 'HU', 'government', 'ted_country'),
  ('ro_ted', 'EU TED (Romania)', 'RO', 'government', 'ted_country'),
  ('bg_ted', 'EU TED (Bulgaria)', 'BG', 'government', 'ted_country'),
  ('hr_ted', 'EU TED (Croatia)', 'HR', 'government', 'ted_country')
ON DUPLICATE KEY UPDATE
  `label` = VALUES(`label`),
  `countryCode` = VALUES(`countryCode`),
  `kind` = VALUES(`kind`),
  `adapter` = VALUES(`adapter`);
