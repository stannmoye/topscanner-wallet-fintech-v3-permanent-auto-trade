-- Advanced support-ticket workspace (administrator + customer).
--
-- Adds administrator triage and quality signals to the existing support-ticket
-- tables, plus two new side tables: administrator-only internal notes and
-- reusable reply templates ("canned responses"). Every change is additive and
-- idempotent (MariaDB ADD COLUMN IF NOT EXISTS / CREATE TABLE IF NOT EXISTS),
-- so it is safe to replay and never rewrites existing rows.
--
-- `starred`            administrator flag used to pin a ticket in the queue.
-- `firstResponseAt`    timestamp of the first administrator reply (first-response SLA).
-- `satisfaction*`      customer satisfaction score/comment captured after resolve/close.
-- support_ticket_notes administrator-only notes, never returned to the customer.
-- support_canned_responses reusable administrator reply templates.
ALTER TABLE `support_tickets`
  ADD COLUMN IF NOT EXISTS `starred` tinyint(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS `firstResponseAt` timestamp NULL,
  ADD COLUMN IF NOT EXISTS `satisfactionRating` tinyint NULL,
  ADD COLUMN IF NOT EXISTS `satisfactionComment` text NULL,
  ADD COLUMN IF NOT EXISTS `satisfactionSubmittedAt` timestamp NULL;

CREATE TABLE IF NOT EXISTS `support_ticket_notes` (
  `id` int NOT NULL AUTO_INCREMENT,
  `ticketId` int NOT NULL,
  `authorId` int NOT NULL,
  `body` text NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `support_ticket_notes_ticket_idx` (`ticketId`)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `support_canned_responses` (
  `id` int NOT NULL AUTO_INCREMENT,
  `adminId` int NULL,
  `title` varchar(120) NOT NULL,
  `body` text NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB;
