-- Tender Bid — Stage 9: expected payout terms for the administrator Auto Wizard.
--
-- Adds the per-tender "expected payout terms" column. This is the plain-language
-- label describing when the contract is expected to be paid to the contractor
-- (for example "Upon Mobilization" or "Monthly Progress Payments"). Sources
-- rarely state it, so the administrator Auto Wizard fills it for tenders that
-- arrive without one, exactly as it does for a missing contract value,
-- qualification amount, procedure, tender type or industry.
--
-- `payoutAt` (the expected payment *date*) is unchanged; this column carries the
-- terms wording alongside it.
--
-- Idempotent and additive, so it is safe to replay.
ALTER TABLE `tenders`
  ADD COLUMN IF NOT EXISTS `payoutTerms` varchar(120) NULL;
