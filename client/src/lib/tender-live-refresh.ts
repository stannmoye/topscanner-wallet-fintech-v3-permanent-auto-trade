/**
 * Live-refresh heartbeat for the customer Tender Bid desk.
 *
 * The owner asked that the Tender Bid menu keep updating "even when the customer
 * is not on the browser or the customer switch to another application as long as
 * the customer browser is still opened … without been affected by switch as long
 * as they have internet". Browsers aggressively throttle — and eventually freeze
 * — main-thread timers in hidden, occluded or backgrounded tabs, so a plain
 * `setInterval` in the page stops firing once the customer switches away.
 *
 * This heartbeat runs the tick inside a dedicated Web Worker, which is not
 * subject to the same background-tab timer throttling, so it keeps beating for as
 * long as the tab stays open and the page has connectivity. When a Worker cannot
 * be created (older engines, a locked-down environment) the module falls back to
 * a main-thread interval, so the desk still refreshes while the page is running.
 *
 * The worker only signals the cadence ("tick"); the page performs the actual
 * tRPC fetches, so no application code or credentials ever run off the main
 * thread. Both a blob worker and a same-origin worker file are permitted by the
 * platform Content-Security-Policy (`worker-src 'self' blob:`).
 */

/** How often the open desk re-checks for newly published tenders. */
export const TENDER_LIVE_REFRESH_INTERVAL_MS = 30_000;

/**
 * The worker body. Deliberately tiny and dependency-free: it starts a single
 * interval on "start", stops it on "stop", and posts "tick" on every beat. The
 * interval value is interpolated so the worker and the page share one constant.
 */
const WORKER_SOURCE = `var timer = null;
self.onmessage = function (event) {
  if (event.data === "start" && timer === null) {
    timer = setInterval(function () { self.postMessage("tick"); }, ${TENDER_LIVE_REFRESH_INTERVAL_MS});
  } else if (event.data === "stop" && timer !== null) {
    clearInterval(timer);
    timer = null;
  }
};`;

/**
 * Start a visibility-agnostic heartbeat. `onTick` is called on every beat until
 * the returned stop function is invoked. The stop function is idempotent and
 * tears the worker (or timer) down completely.
 */
export function startTenderLiveRefresh(
  onTick: () => void,
  intervalMs: number = TENDER_LIVE_REFRESH_INTERVAL_MS,
): () => void {
  let stopped = false;
  const fire = () => { if (!stopped) onTick(); };

  const canUseWorker = typeof Worker !== "undefined"
    && typeof Blob !== "undefined"
    && typeof URL !== "undefined"
    && typeof URL.createObjectURL === "function";

  if (canUseWorker) {
    let objectUrl: string | null = null;
    let worker: Worker | null = null;
    try {
      objectUrl = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: "text/javascript" }));
      worker = new Worker(objectUrl);
    } catch {
      worker = null;
    }
    if (worker) {
      const active = worker;
      active.onmessage = (event: MessageEvent) => { if (event.data === "tick") fire(); };
      // A broken worker must degrade to "no heartbeat", never break the desk.
      active.onerror = () => {};
      active.postMessage("start");
      return () => {
        stopped = true;
        active.onmessage = null;
        active.onerror = null;
        try { active.terminate(); } catch { /* worker already gone */ }
        if (objectUrl) { try { URL.revokeObjectURL(objectUrl); } catch { /* already revoked */ } }
      };
    }
    if (objectUrl) { try { URL.revokeObjectURL(objectUrl); } catch { /* already revoked */ } }
  }

  // Fallback: a main-thread interval. Browsers may throttle this while the tab is
  // hidden, but it still refreshes the desk whenever the page is running.
  const id = setInterval(fire, Math.max(1, Math.floor(intervalMs)));
  return () => { stopped = true; clearInterval(id); };
}
