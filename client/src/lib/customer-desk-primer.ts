import type { trpc } from "@/lib/trpc";
import { writeTenderDeskHead } from "@/lib/tender-desk-session";

/**
 * Customer desk session primer (client side).
 *
 * Switching between the ten investment menus used to pay a full catalogue
 * round-trip the first time each desk was opened. This primer runs once when the
 * customer workspace mounts — right after sign-in, or on a restored session —
 * and asks the server for the first page (first {@link DESK_HEAD_ROWS} rows) of
 * every desk catalogue in a single bounded request. Each desk's rows are then
 * stored in the query cache, so opening a menu paints instantly from that head
 * while its full catalogue streams in.
 *
 * The head is stored deliberately stale, so each desk still refreshes itself the
 * moment it is opened; the primer only removes the empty first paint. It is an
 * optimisation throughout: it runs at most once and never throws.
 *
 * Tender Bid streams its catalogue page by page rather than from a single query,
 * so its head is written to the browser session (see `tender-desk-session`)
 * instead of the query cache; the desk reads it for the instant first paint.
 */

type TrpcUtils = ReturnType<typeof trpc.useUtils>;

/** Rows kept for each menu before the full catalogue loads on switch. */
export const DESK_HEAD_ROWS = 20;

/** The subset of a query cache entry this primer writes to. */
type Seedable = {
  setData: (input: undefined, output: unknown, options?: { updatedAt?: number }) => void;
};

/** (desk key in the head payload) → (the menu's query cache entry). */
const DESK_CACHE_TARGETS: ReadonlyArray<readonly [string, (utils: TrpcUtils) => Seedable]> = [
  ["treasury", (u) => u.customer.treasuryBonds.market as unknown as Seedable],
  ["cooperateDept", (u) => u.customer.cooperateDept.market as unknown as Seedable],
  ["litigationFunds", (u) => u.customer.litigationFunds.market as unknown as Seedable],
  ["ipRoyalties", (u) => u.customer.ipRoyalties.market as unknown as Seedable],
  ["musicRoyalties", (u) => u.customer.musicRoyalties.market as unknown as Seedable],
  ["agroInvestment", (u) => u.customer.agroInvestment.market as unknown as Seedable],
  ["carbonCredit", (u) => u.customer.carbonCredit.market as unknown as Seedable],
  ["greenEnergy", (u) => u.customer.greenEnergy.market as unknown as Seedable],
  ["lending", (u) => u.customer.lending.desk as unknown as Seedable],
];

let primed = false;

/** Test-only: allow the primer to run again within the same process. */
export function resetCustomerDeskPrimerForTest(): void {
  primed = false;
}

/**
 * Read every desk head once per session and store each menu's first rows in its
 * query cache. Safe to call on every mount: it runs at most once and swallows
 * every error so a priming failure only means a menu loads normally.
 */
export async function primeCustomerDeskSession(utils: TrpcUtils): Promise<void> {
  if (primed) return;
  primed = true;
  try {
    const heads = (await utils.customer.deskHeads.fetch()) as Record<string, unknown> | undefined;
    if (!heads) return;
    // Tender Bid paints from a session-cached head instead of a query cache: its
    // desk streams its catalogue page by page, so the head is stored in the
    // browser session for the instant first paint when the tab is switched to.
    const tenderHead = heads.tender as { tenders?: unknown[] } | undefined;
    if (tenderHead?.tenders) writeTenderDeskHead(tenderHead.tenders);
    for (const [key, resolve] of DESK_CACHE_TARGETS) {
      const head = heads[key];
      if (!head) continue;
      // Store as stale (updatedAt 0) so the desk repaints from the server the
      // instant it is opened, replacing the seeded head with the full catalogue.
      resolve(utils).setData(undefined, head, { updatedAt: 0 });
    }
  } catch {
    // Priming is an optimisation only; a failure leaves the normal load path.
  }
}
