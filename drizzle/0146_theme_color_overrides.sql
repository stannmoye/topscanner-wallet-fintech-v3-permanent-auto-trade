-- Administrator "Theme Colors" overrides.
--
-- Each row recolours one slot of one customer-portal theme: for token scope a
-- semantic design token (e.g. `text`, `surface`), for region scope a colour slot
-- inside a named page region (Stage 2). Overrides are scoped to the customer
-- portal and to a single theme, so switching themes switches the whole colour
-- set. A row exists ONLY when it differs from the shipped default; restoring
-- deletes the row so client/src/theme-system.css applies its shipped value.
--
-- Additive and idempotent (`CREATE TABLE IF NOT EXISTS`), safe to replay. The
-- same shape is provisioned defensively at runtime by the memoized
-- `ensureThemeColorOverridesSchema()` helper in `server/themeColors.ts`, so hosts
-- that only run the guarded main migrations still converge.
CREATE TABLE IF NOT EXISTS `v5_theme_color_overrides` (
  `id` int NOT NULL AUTO_INCREMENT,
  `theme` varchar(40) NOT NULL,
  `scopeType` enum('token','region') NOT NULL DEFAULT 'token',
  `tokenKey` varchar(40) NOT NULL DEFAULT '',
  `regionKey` varchar(60) NOT NULL DEFAULT '',
  `slot` varchar(40) NOT NULL DEFAULT '',
  `colorValue` varchar(64) NOT NULL,
  `enabled` tinyint(1) NOT NULL DEFAULT 1,
  `createdBy` int NULL,
  `updatedBy` int NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `v5_theme_color_overrides_target` (`theme`, `scopeType`, `tokenKey`, `regionKey`, `slot`),
  KEY `v5_theme_color_overrides_theme_idx` (`theme`, `scopeType`, `enabled`)
) ENGINE=InnoDB;
