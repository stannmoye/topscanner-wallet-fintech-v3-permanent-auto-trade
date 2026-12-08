import { setAdminTreasuryBondInstrumentEnabled } from "./treasuryBondInstruments";
import { setAdminCooperateDeptCompanyEnabled } from "./cooperateDeptCompanies";
import { setAdminLitigationBundleEnabled, setAdminLitigationDossierEnabled } from "./litigationFundDossiers";
import { setAdminIpRoyaltyDossierEnabled, setAdminIpRoyaltyPortfolioEnabled } from "./ipRoyaltiesDossiers";
import { setAdminGreenEnergyDossierEnabled } from "./greenEnergyDossiers";
import { setAdminMusicDossierEnabled } from "./musicRoyaltyDossiers";
import { setAdminCarbonDossierEnabled } from "./carbonCreditDossiers";
import { setAdminAgroDossierEnabled } from "./agroInvestmentDossiers";
import { setAdminLenderReserveEnabled, setAdminLendingLoanEnabled } from "./lendingDossiers";

/**
 * Generic bulk enable/disable for the administrator-published investment
 * catalogues (treasury, cooperate-department, litigation, IP royalties, green
 * energy, music royalties, carbon credit, agro, lending).
 *
 * Each desk's single-item setter already validates the value, applies the change
 * and writes its own append-only audit row. This dispatcher simply calls that
 * tested setter once per selected id, so a bulk action behaves exactly like a
 * sequence of individual toggles — one summary audit row is added to record the
 * batch. A failing id is reported back rather than rolling back the rest, and no
 * desk is ever inferred: only the explicitly listed ids are touched.
 */

/** The catalogue desks that expose an enable/disable flag. */
export const CATALOGUE_BULK_DESKS = {
  treasuryInstrument: "treasuryInstrument",
  cooperateDeptCompany: "cooperateDeptCompany",
  litigationDossier: "litigationDossier",
  litigationBundle: "litigationBundle",
  ipRoyaltyDossier: "ipRoyaltyDossier",
  ipRoyaltyPortfolio: "ipRoyaltyPortfolio",
  greenEnergyDossier: "greenEnergyDossier",
  musicDossier: "musicDossier",
  carbonDossier: "carbonDossier",
  agroDossier: "agroDossier",
  lendingLoan: "lendingLoan",
  lenderReserve: "lenderReserve",
} as const;

export type CatalogueBulkDesk = keyof typeof CATALOGUE_BULK_DESKS;

type Setter = (adminId: number, id: string, enabled: boolean) => Promise<unknown>;

const SETTERS: Record<CatalogueBulkDesk, Setter> = {
  treasuryInstrument: setAdminTreasuryBondInstrumentEnabled,
  cooperateDeptCompany: setAdminCooperateDeptCompanyEnabled,
  litigationDossier: setAdminLitigationDossierEnabled,
  litigationBundle: setAdminLitigationBundleEnabled,
  ipRoyaltyDossier: setAdminIpRoyaltyDossierEnabled,
  ipRoyaltyPortfolio: setAdminIpRoyaltyPortfolioEnabled,
  greenEnergyDossier: setAdminGreenEnergyDossierEnabled,
  musicDossier: setAdminMusicDossierEnabled,
  carbonDossier: setAdminCarbonDossierEnabled,
  agroDossier: setAdminAgroDossierEnabled,
  lendingLoan: setAdminLendingLoanEnabled,
  lenderReserve: setAdminLenderReserveEnabled,
};

/** Upper bound on items toggled in one bulk request. */
export const CATALOGUE_BULK_MAX_IDS = 500;

export type CatalogueBulkResult = {
  desk: CatalogueBulkDesk;
  enabled: boolean;
  updated: string[];
  failed: { id: string; message: string }[];
  updatedCount: number;
  failedCount: number;
};

/**
 * Enable or disable many catalogue items in one request. Every id is normalised,
 * de-duplicated and capped before any work runs; missing ids are reported as
 * failures without aborting the batch.
 */
export async function setAdminCatalogueEnabledBulk(
  adminId: number,
  input: { desk: CatalogueBulkDesk; ids: string[]; enabled: boolean },
): Promise<CatalogueBulkResult> {
  const setter = SETTERS[input.desk];
  if (!setter) throw new Error("Select a catalogue to update.");
  const ids = Array.from(new Set((input.ids ?? []).map((value) => String(value ?? "").trim()).filter(Boolean)));
  if (!ids.length) throw new Error("Select at least one item.");
  if (ids.length > CATALOGUE_BULK_MAX_IDS) throw new Error(`Select no more than ${CATALOGUE_BULK_MAX_IDS} items at once.`);

  const enabled = Boolean(input.enabled);
  const updated: string[] = [];
  const failed: { id: string; message: string }[] = [];
  for (const id of ids) {
    try {
      await setter(adminId, id, enabled);
      updated.push(id);
    } catch (error) {
      failed.push({ id, message: error instanceof Error ? error.message : "Update failed." });
    }
  }
  return {
    desk: input.desk,
    enabled,
    updated,
    failed,
    updatedCount: updated.length,
    failedCount: failed.length,
  };
}
