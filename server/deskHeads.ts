/**
 * Customer desk session primer (server side).
 *
 * The customer portal carries ten investment menus; switching between them used
 * to pay a full catalogue round-trip before anything painted. This module builds
 * a lightweight "head" of every desk catalogue — the same dashboard the desk
 * already serves, trimmed to its first {@link DESK_HEAD_ROWS} rows — so the
 * client can seed each menu's cache the moment the customer signs in. The menu
 * then paints instantly from the head while its full catalogue streams in when
 * the customer actually switches to it.
 *
 * The desk catalogues are already kept warm on sign-in
 * (`server/deskCatalogueWarmup.ts`), so reading them here is cheap. The build
 * runs at a small, bounded concurrency and never fails the session: a desk that
 * cannot be read is simply omitted from the head set and loads normally when it
 * is opened.
 */

import { getTenderDeskHead } from "./modules/tender/customerDesk";
import { getTreasuryBondDashboard } from "./treasuryBonds";
import { getCooperateDeptDashboard } from "./cooperateDept";
import { getLitigationFundsDashboard } from "./litigationFunds";
import { getIpRoyaltiesDashboard } from "./ipRoyalties";
import { getMusicRoyaltiesDashboard } from "./musicRoyalties";
import { getAgroInvestmentDashboard } from "./agroInvestments";
import { getCarbonInvestmentDashboard } from "./carbonCredits";
import { getGreenEnergyInvestmentDashboard } from "./greenEnergy";
import { getLendingDesk } from "./lending";

/** How many rows of each desk catalogue the session head carries. */
export const DESK_HEAD_ROWS = 20;

/** Build at most this many desk heads at once so a sign-in never floods storage. */
const HEAD_CONCURRENCY = 3;

type DeskHeadSpec = {
  /** Key the client uses to seed the matching menu (mirrors the customer router). */
  key: string;
  /** The list field of that desk's dashboard payload (varies per menu). */
  listField: string;
  /** The desk's own dashboard reader, so the head carries the exact same shape. */
  build: (userId: number) => Promise<Record<string, unknown>>;
};

const DESK_HEAD_SPECS: readonly DeskHeadSpec[] = [
  // Tender Bid reads its own index-backed head (newest tenders first); it is the
  // menu the owner asked to preload so it no longer pays a catalogue round-trip
  // when the tab is switched to.
  { key: "tender", listField: "tenders", build: () => getTenderDeskHead() },
  { key: "treasury", listField: "instruments", build: getTreasuryBondDashboard },
  { key: "cooperateDept", listField: "companies", build: getCooperateDeptDashboard },
  { key: "litigationFunds", listField: "cases", build: getLitigationFundsDashboard },
  { key: "ipRoyalties", listField: "rights", build: getIpRoyaltiesDashboard },
  { key: "musicRoyalties", listField: "opportunities", build: getMusicRoyaltiesDashboard },
  { key: "agroInvestment", listField: "opportunities", build: getAgroInvestmentDashboard },
  { key: "carbonCredit", listField: "opportunities", build: getCarbonInvestmentDashboard },
  { key: "greenEnergy", listField: "opportunities", build: getGreenEnergyInvestmentDashboard },
  { key: "lending", listField: "loans", build: getLendingDesk },
];

/**
 * Read every customer desk catalogue and trim each to its first
 * {@link DESK_HEAD_ROWS} rows. Returns a map keyed by desk; a desk whose read
 * fails is left out (the menu still loads normally when opened).
 */
export async function buildCustomerDeskHeads(userId: number): Promise<Record<string, unknown>> {
  const heads: Record<string, unknown> = {};
  const queue = [...DESK_HEAD_SPECS];
  const workers = Array.from({ length: Math.min(HEAD_CONCURRENCY, queue.length) }, async () => {
    for (;;) {
      const spec = queue.shift();
      if (!spec) return;
      try {
        const dashboard = await spec.build(userId);
        const rows = Array.isArray((dashboard as Record<string, unknown>)[spec.listField])
          ? ((dashboard as Record<string, unknown>)[spec.listField] as unknown[])
          : [];
        heads[spec.key] = { ...dashboard, [spec.listField]: rows.slice(0, DESK_HEAD_ROWS) };
      } catch (error) {
        console.warn(`[DeskHeads] ${spec.key} head build failed: ${error instanceof Error ? error.message : "UnknownError"}`);
      }
    }
  });
  await Promise.all(workers);
  return heads;
}
