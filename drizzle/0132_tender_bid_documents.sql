-- Tender Bid — customer bid documents.
--
-- A customer may attach optional supporting documents (proposal report, company
-- licence, company bank statement or anything else) to a bid they have placed.
-- Only PDF files are stored; the bytes live in the private `tender-bid-documents`
-- storage namespace and the row here records the metadata so the administrator
-- desk can list each bid's documents and stream them for download.
--
-- Idempotent and additive, so it is safe to replay.
CREATE TABLE IF NOT EXISTS `tender_bid_documents` (
  `id` int NOT NULL AUTO_INCREMENT,
  `bidId` int NOT NULL,
  `tenderId` int NOT NULL,
  `userId` int NOT NULL,
  `documentType` varchar(40) NOT NULL,
  `fileName` varchar(255) NOT NULL,
  `mimeType` varchar(160) NOT NULL,
  `sizeBytes` int NOT NULL,
  `storageKey` varchar(512) NOT NULL,
  `sha256` varchar(64) NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `tender_bid_documents_bid_created_idx` (`bidId`, `createdAt`),
  UNIQUE KEY `tender_bid_documents_storage_uq` (`storageKey`)
) ENGINE=InnoDB;
