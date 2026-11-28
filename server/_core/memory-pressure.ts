// Stage 4: recoverable, non-authoritative caches released when the process is
// under memory pressure.
//
// Every cache reached from here is a pure performance cache: it is rebuilt on
// demand from the authoritative source (the database, or the same live provider
// the value originally came from). Dropping it can therefore never change a
// balance, a hold, a debit, a trade, a rate that is actually applied, or a
// ledger entry — it only costs one extra fetch on the next caller. This is the
// distinction that makes shedding safe to do automatically from a timer.
import { invalidateMiningTokenRateCache } from "../mining-store";
import { clearTradingFxRateCache } from "../db";
import { clearCompanySpotlightOrderCache } from "../modules/company-spotlight-rotation";

export type MemoryShedResult = { cachesShed: string[]; gcRequested: boolean };

/**
 * Release every recoverable cache and, when the runtime exposes it (i.e. the
 * process was started with `--expose-gc`), ask V8 to collect. Safe to call from
 * a timer: it performs no I/O, never throws, and never touches authoritative
 * state. Returns what was released for logging.
 */
export function shedRecoverableMemory(): MemoryShedResult {
  const cachesShed: string[] = [];
  const shed = (name: string, release: () => void) => {
    try {
      release();
      cachesShed.push(name);
    } catch {
      // Shedding is best-effort; a failing cache must never break the watchdog.
    }
  };
  shed("mining-token-rate", invalidateMiningTokenRateCache);
  shed("trading-fx-rate", clearTradingFxRateCache);
  shed("company-spotlight-order", clearCompanySpotlightOrderCache);

  const gc = (globalThis as { gc?: () => void }).gc;
  let gcRequested = false;
  if (typeof gc === "function") {
    gcRequested = true;
    try {
      gc();
    } catch {
      // Forced collection is opportunistic; ignore a runtime that refuses it.
    }
  }
  return { cachesShed, gcRequested };
}
