/**
 * Customer desk warm-up.
 *
 * The customer portal carries ten investment menus (Tender Bid, Treasury Bond,
 * Cooperate Dept, Litigation Funds, IP Royalties, Music Royalties, Agro
 * Investment, Carbon Credit, Green Energy and Lending). Each menu reads a live
 * catalogue that is rebuilt from free public data sources and cached in memory
 * for ten minutes. Without a warm-up, the first visit to a cold (or expired)
 * menu pays the full upstream build cost, which is what made switching between
 * menus feel slow.
 *
 * This module prefetches every desk catalogue in the background when a customer
 * signs in, so the caches are already hot when the customer starts switching
 * menus. It is deliberately gentle so it never overloads the server or the
 * upstream providers:
 *
 *  - it runs at most {@link WARMUP_CONCURRENCY} desks at a time;
 *  - it de-duplicates concurrent calls, so a burst of logins starts one warm-up;
 *  - it skips a fresh warm-up within {@link WARMUP_COOLDOWN_MS}, because the
 *    catalogues are already cached (and each catalogue read is itself
 *    stale-while-revalidate, so it returns instantly once warm);
 *  - it never blocks or fails a sign-in — it is fire-and-forget and every error
 *    is swallowed after being logged.
 */

import { getTreasuryBondCatalogue } from "@shared/treasury-bond-catalogue";
import { getCooperateDeptCatalogue } from "@shared/cooperate-dept-catalogue";
import { getLitigationFundsCatalogue } from "@shared/litigation-funds-catalogue";
import { getIpRoyaltiesCatalogue } from "@shared/ip-royalties-catalogue";
import { getMusicRoyaltiesCatalogue } from "@shared/music-royalties-catalogue";
import { getAgroInvestmentCatalogue } from "@shared/agro-investment-catalogue";
import { getCarbonInvestmentCatalogue } from "@shared/carbon-credit-catalogue";
import { getGreenEnergyInvestmentCatalogue } from "@shared/green-energy-catalogue";
import { getLendingCatalogue } from "@shared/lending-catalogue";
import { getTenderDeskHead } from "./modules/tender/customerDesk";

/** One prefetch task per customer desk menu (Tender Bid is index-backed and fast). */
const DESK_WARMERS: ReadonlyArray<{ name: string; warm: () => Promise<unknown> }> = [
  { name: "tender", warm: () => getTenderDeskHead() },
  { name: "treasury", warm: () => getTreasuryBondCatalogue() },
  { name: "cooperate", warm: () => getCooperateDeptCatalogue() },
  { name: "litigation", warm: () => getLitigationFundsCatalogue() },
  { name: "ipRoyalties", warm: () => getIpRoyaltiesCatalogue() },
  { name: "music", warm: () => getMusicRoyaltiesCatalogue() },
  { name: "agro", warm: () => getAgroInvestmentCatalogue() },
  { name: "carbon", warm: () => getCarbonInvestmentCatalogue() },
  { name: "greenEnergy", warm: () => getGreenEnergyInvestmentCatalogue() },
  { name: "lending", warm: () => getLendingCatalogue() },
];

/** Run at most this many desk prefetches concurrently so login never floods upstream. */
const WARMUP_CONCURRENCY = 2;

/** Skip a repeat warm-up within this window; the catalogues are already hot. */
const WARMUP_COOLDOWN_MS = 5 * 60 * 1000;

/**
 * Delay before the prefetch actually starts. Sign-in also serves the wallet
 * balance and package summary from the same pool; letting those finish first
 * keeps the sign-in path responsive while the desks are only needed once the
 * customer starts switching menus.
 */
const WARMUP_DELAY_MS = 4_000;

let warmupInFlight: Promise<void> | null = null;
let lastWarmupStartedAt = 0;

async function runWarmup(): Promise<void> {
  const queue = [...DESK_WARMERS];
  const workers = Array.from({ length: Math.min(WARMUP_CONCURRENCY, queue.length) }, async () => {
    for (;;) {
      const next = queue.shift();
      if (!next) return;
      try {
        await next.warm();
      } catch (error) {
        console.warn(`[DeskWarmup] ${next.name} prefetch failed: ${error instanceof Error ? error.message : "UnknownError"}`);
      }
    }
  });
  await Promise.all(workers);
}

/**
 * Fire-and-forget prefetch of every customer desk catalogue, called on sign-in
 * so the desks are already cached (and any stale cache is revalidated) by the
 * time the customer switches menus. Never blocks the response and never throws.
 */
export function warmCustomerDeskCatalogues(): void {
  const now = Date.now();
  if (warmupInFlight) return;
  if (now - lastWarmupStartedAt < WARMUP_COOLDOWN_MS) return;
  lastWarmupStartedAt = now;
  // Defer the actual prefetch so the sign-in-critical requests (session, wallet
  // balance, package summary) are served first. The timer is unref'd so a
  // pending warm-up never keeps the process alive, and warmupInFlight is held
  // for the whole window so a burst of logins still starts exactly one warm-up.
  warmupInFlight = new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      runWarmup()
        .catch(() => undefined)
        .finally(resolve);
    }, WARMUP_DELAY_MS);
    timer.unref?.();
  }).finally(() => {
    warmupInFlight = null;
  });
}

/** Test-only: clear the warm-up throttle state. */
export function __resetDeskWarmupForTest(): void {
  warmupInFlight = null;
  lastWarmupStartedAt = 0;
}
