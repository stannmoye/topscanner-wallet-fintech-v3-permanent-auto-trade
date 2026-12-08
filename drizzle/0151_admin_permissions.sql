-- Administrator per-menu permissions.
--
-- One row per administrator account. `grantedGroups` is a JSON array of the
-- top-level admin menu unit ids (see `shared/admin-permissions.ts`) that the
-- account may use. Every administrator is created with the full set of units;
-- the first administrator ever created (the main administrator) always keeps
-- full access and is the only account allowed to edit another account's grants
-- from the portal. A NULL `grantedGroups` means "not restricted" (full access).
--
-- Idempotent and additive so a host that boots through guarded-main-migrate
-- alone repairs the table on start.
CREATE TABLE IF NOT EXISTS `admin_permissions` (
  `id` int AUTO_INCREMENT NOT NULL,
  `userId` int NOT NULL,
  `grantedGroups` json,
  `updatedBy` int,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `admin_permissions_id` PRIMARY KEY(`id`),
  CONSTRAINT `admin_permissions_userId_unique` UNIQUE(`userId`)
);
