-- Administrator "Publish" command centre — customer-facing information pages.
--
-- Additive and idempotent (`CREATE TABLE IF NOT EXISTS`), safe to replay:
--   * `content_pages`         — page identity, customer-drawer collection, the
--     sub-page tree (parentId/sortOrder), menu visibility and draft/published
--     status for the White Paper, Roadmap, Research, Knowledge Base,
--     Documentation, FAQs, Trading Guide, Risk Disclosure, Legal Documents and
--     News & Updates pages.
--   * `content_page_versions` — immutable, versioned page body: the typed
--     builder blocks, the page theme and an optional raw-HTML override. One
--     `published` version per page; one mutable `draft`.
--   * `content_audit_events`  — append-only administrator audit trail.
--
-- The same shape is provisioned defensively at runtime by the memoized
-- `ensureContentPublishingSchema()` helper in `server/publishing.ts`, so hosts
-- that only run the guarded main migrations still converge. This file is the
-- canonical, journal-tracked definition.
CREATE TABLE IF NOT EXISTS `content_pages` (
  `id` int NOT NULL AUTO_INCREMENT,
  `collection` varchar(40) NOT NULL,
  `slug` varchar(96) NOT NULL,
  `title` varchar(200) NOT NULL,
  `parentId` int NULL,
  `sortOrder` int NOT NULL DEFAULT 0,
  `icon` varchar(40) NOT NULL DEFAULT '',
  `showInMenu` tinyint(1) NOT NULL DEFAULT 1,
  `status` enum('draft','published') NOT NULL DEFAULT 'draft',
  `currentVersionId` int NULL,
  `createdBy` int NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `content_pages_collection_slug_unique` (`collection`, `slug`),
  KEY `content_pages_collection_order_idx` (`collection`, `parentId`, `sortOrder`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `content_page_versions` (
  `id` int NOT NULL AUTO_INCREMENT,
  `pageId` int NOT NULL,
  `versionLabel` varchar(40) NOT NULL,
  `status` enum('draft','published','archived') NOT NULL DEFAULT 'draft',
  `title` varchar(200) NOT NULL,
  `summary` text NULL,
  `blocksJson` longtext NOT NULL,
  `themeJson` text NOT NULL,
  `htmlContent` longtext NULL,
  `seoTitle` varchar(200) NOT NULL DEFAULT '',
  `seoDescription` text NULL,
  `createdBy` int NULL,
  `publishedBy` int NULL,
  `publishedAt` timestamp NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `content_page_versions_page_status_idx` (`pageId`, `status`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `content_audit_events` (
  `id` int NOT NULL AUTO_INCREMENT,
  `actorUserId` int NULL,
  `action` varchar(80) NOT NULL,
  `collection` varchar(40) NULL,
  `pageId` int NULL,
  `entityId` varchar(80) NULL,
  `metadataJson` text NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `content_audit_events_action_idx` (`collection`, `createdAt`)
) ENGINE=InnoDB;
