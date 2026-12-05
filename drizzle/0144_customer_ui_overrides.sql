-- Administrator "Edit Content → Customer UI" search/replace rules.
--
-- Each row names a piece of customer-facing copy to find on a rendered customer
-- page and the text that replaces it. `scopeType` is `section` (the rule only
-- applies while its customer page is open) or `global` (applies on every page).
-- The customer portal applies enabled rules to the live DOM at runtime; this
-- table is the durable, auditable store the admin console writes to.
--
-- Additive and idempotent (`CREATE TABLE IF NOT EXISTS`), safe to replay. The
-- same shape is provisioned defensively at runtime by the memoized
-- `ensureCustomerUiOverridesSchema()` helper in `server/customerUiOverrides.ts`,
-- so hosts that only run the guarded main migrations still converge.
CREATE TABLE IF NOT EXISTS `customer_ui_overrides` (
  `id` int NOT NULL AUTO_INCREMENT,
  `scopeType` enum('section','global') NOT NULL DEFAULT 'section',
  `section` varchar(64) NULL,
  `searchText` varchar(400) NOT NULL,
  `replaceText` varchar(400) NOT NULL,
  `matchMode` enum('contains','exact') NOT NULL DEFAULT 'contains',
  `enabled` tinyint(1) NOT NULL DEFAULT 1,
  `createdBy` int NULL,
  `updatedBy` int NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `customer_ui_overrides_scope_idx` (`scopeType`, `section`, `enabled`)
) ENGINE=InnoDB;
