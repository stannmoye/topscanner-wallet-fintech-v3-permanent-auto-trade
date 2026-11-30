-- Tender Bid — desk read-path indexes.
--
-- The desk cap is raised from 18,000 to 76,000 rows, so every catalogue read must
-- stay index-backed as the table grows. Each read path has a fixed ORDER BY over
-- a nullable timestamp then `id`, which without an index forces a filesort over
-- the whole table before the first row can be returned:
--
--   * the customer volume pass and the instant head — `ORDER BY publishedAt DESC, id DESC`
--     (`tenders_published_id_idx`),
--   * the per-country coverage pass — `PARTITION BY countryCode ORDER BY publishedAt DESC, id DESC`
--     (`tenders_country_published_id_idx`),
--   * the administrator correction desk and its instant head — `ORDER BY lastSyncedAt DESC, id DESC`
--     (`tenders_last_synced_id_idx`).
--
-- These are plain covering indexes: they change no data and are safe to replay.
CREATE INDEX IF NOT EXISTS `tenders_published_id_idx`
  ON `tenders` (`publishedAt`, `id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `tenders_country_published_id_idx`
  ON `tenders` (`countryCode`, `publishedAt`, `id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `tenders_last_synced_id_idx`
  ON `tenders` (`lastSyncedAt`, `id`);
