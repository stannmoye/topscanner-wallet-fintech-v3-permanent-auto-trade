-- Owner-directed KYC completion, phase 0: administrator-configurable capture and
-- KYC-gated withdrawal limits.
--
-- Three additive, idempotent tables back the new controls:
--   * kyc_withdrawal_limits    — the KYC -> withdrawal bridge. One row per KYC
--                                level (or the unverified "NONE" base) per
--                                currency; a '*' currency is the fallback. A
--                                stored 0 means "no ceiling" for that dimension.
--   * kyc_liveness_challenges  — the admin-editable active-liveness prompt
--                                catalogue the camera guide draws from.
--   * kyc_capture_instructions — the admin-editable on-screen positioning copy.
--
-- Enforcement of the withdrawal limits is deliberately OFF until an
-- administrator turns it on (kyc_settings.withdrawal_limit_enforced), so this
-- migration changes no existing behaviour. Every statement is safe to replay,
-- which is what scripts/guarded-main-migrate.mjs reconcileKycAccessSchema relies
-- on for main-migration-only hosts.
CREATE TABLE IF NOT EXISTS `kyc_withdrawal_limits` (
  `id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `levelCode` VARCHAR(16) NOT NULL,
  `currency` VARCHAR(12) NOT NULL DEFAULT '*',
  `perTransactionMinor` BIGINT NOT NULL DEFAULT 0,
  `dailyMinor` BIGINT NOT NULL DEFAULT 0,
  `monthlyMinor` BIGINT NOT NULL DEFAULT 0,
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `updatedBy` INT NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `kyc_withdrawal_limits_level_currency_unique` (`levelCode`,`currency`)
) ENGINE=InnoDB;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `kyc_liveness_challenges` (
  `id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `code` VARCHAR(32) NOT NULL,
  `label` VARCHAR(120) NOT NULL,
  `instruction` VARCHAR(240) NOT NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `rank` INT NOT NULL DEFAULT 0,
  `updatedBy` INT NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `kyc_liveness_challenges_code_unique` (`code`)
) ENGINE=InnoDB;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `kyc_capture_instructions` (
  `id` INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `step` VARCHAR(48) NOT NULL,
  `locale` VARCHAR(12) NOT NULL DEFAULT 'en',
  `title` VARCHAR(160) NOT NULL,
  `body` VARCHAR(400) NOT NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `updatedBy` INT NULL,
  `createdAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `kyc_capture_instructions_step_locale_unique` (`step`,`locale`)
) ENGINE=InnoDB;
--> statement-breakpoint
INSERT IGNORE INTO `kyc_liveness_challenges` (`code`,`label`,`instruction`,`rank`) VALUES
  ('BLINK','Blink','Slowly blink your eyes once.',10),
  ('TURN_LEFT','Turn left','Slowly turn your head to the left.',20),
  ('TURN_RIGHT','Turn right','Slowly turn your head to the right.',30),
  ('SMILE','Smile','Smile naturally, then relax.',40),
  ('LOOK_UP','Look up','Look up, then back to the camera.',50),
  ('HOLD_STILL','Hold still','Keep your face still inside the oval.',60),
  ('MOVE_CLOSER','Move closer','Move a little closer to the camera.',70);
--> statement-breakpoint
INSERT IGNORE INTO `kyc_capture_instructions` (`step`,`locale`,`title`,`body`) VALUES
  ('FACE_GUIDE','en','Position your face','Centre your face inside the oval and hold your device steady.'),
  ('FACE_NOT_FOUND','en','No face detected','Make sure your whole face is in the frame and there is enough light.'),
  ('MOVE_CLOSER','en','Move closer','Come a little closer so your face fills the oval.'),
  ('MOVE_BACK','en','Move back','Move slightly back so your whole face fits in the oval.'),
  ('HOLD_STILL','en','Hold still','Keep still for a moment while we capture your face.'),
  ('TOO_DARK','en','Too dark','Move somewhere brighter or turn on a light.'),
  ('TOO_BRIGHT','en','Too bright','Reduce the light shining on your face.'),
  ('MULTIPLE_FACES','en','One face only','Make sure only you are in the frame.'),
  ('DOCUMENT_GUIDE','en','Position your document','Fill the frame with your document and keep it flat and well lit.'),
  ('DOCUMENT_GLARE','en','Remove glare','Tilt the document slightly to remove reflections.');
