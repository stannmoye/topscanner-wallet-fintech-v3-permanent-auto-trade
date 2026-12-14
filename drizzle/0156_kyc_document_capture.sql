-- Owner-directed KYC completion, phase 2: real document capture and 1:1 face match.
--
-- Additive, idempotent columns that back the Phase 2 capture pipeline:
--   * kyc_documents.captureMode   — how the front image arrived (CAMERA | UPLOAD).
--   * kyc_documents.ocrJson       — the on-device OCR text/word boxes posted back.
--   * kyc_documents.mrzJson       — the server's independent MRZ re-derivation.
--   * kyc_documents.qualityJson   — capture-quality signals (blur / glare / size).
--   * kyc_documents.portraitDescriptorJson — the on-device 128-D portrait descriptor
--                                           used later for the 1:1 face match.
--   * kyc_face_verifications.selfieStorageKey — the reference selfie for the 1:1 match.
--
-- The two extra retention rows keep the raw selfie and liveness clip short-lived,
-- consistent with the existing raw_camera_capture policy. Every statement is safe
-- to replay, which is what scripts/guarded-main-migrate.mjs
-- reconcileKycDocumentCaptureSchema relies on for main-migration-only hosts.
ALTER TABLE `kyc_documents` ADD COLUMN IF NOT EXISTS `captureMode` VARCHAR(24) NOT NULL DEFAULT 'UPLOAD';
--> statement-breakpoint
ALTER TABLE `kyc_documents` ADD COLUMN IF NOT EXISTS `ocrJson` TEXT NULL;
--> statement-breakpoint
ALTER TABLE `kyc_documents` ADD COLUMN IF NOT EXISTS `mrzJson` TEXT NULL;
--> statement-breakpoint
ALTER TABLE `kyc_documents` ADD COLUMN IF NOT EXISTS `qualityJson` TEXT NULL;
--> statement-breakpoint
ALTER TABLE `kyc_documents` ADD COLUMN IF NOT EXISTS `portraitDescriptorJson` TEXT NULL;
--> statement-breakpoint
ALTER TABLE `kyc_face_verifications` ADD COLUMN IF NOT EXISTS `selfieStorageKey` VARCHAR(512) NULL;
--> statement-breakpoint
INSERT IGNORE INTO `kyc_retention_policies` (`dataType`,`retentionDays`,`deletionMode`) VALUES
  ('selfie_capture',1,'DELETE'),
  ('liveness_clip',1,'DELETE');
