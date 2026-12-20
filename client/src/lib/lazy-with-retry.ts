import { lazy, type ComponentType, type LazyExoticComponent } from "react";

/**
 * Chunk-load recovery for lazily imported desk components.
 *
 * Every portal desk is declared as `lazy(() => import("@/components/..."))`.
 * React caches the promise a `lazy` factory settles on, so once a dynamic import
 * rejects the component stays broken for the rest of the page's life — the user
 * sees "This … workspace could not be displayed" and only a reload clears it.
 *
 * That rejection is almost always a chunk the browser can no longer fetch: just
 * after a deploy the running page still references the previous build's hashed
 * filenames, which now 404. The recovery is to (a) retry the import so a purely
 * transient network blip is absorbed in place, and (b) when the failure still
 * looks like a missing chunk, drop the stale service-worker caches, ask the
 * service worker to update and retry once more — all WITHOUT reloading the page.
 * A full-page reboot mid-session was itself a source of the "app keeps
 * refreshing" experience; if the chunk is truly gone the error is surfaced to
 * the render boundary, which offers a deliberate, user-initiated reload instead.
 */

const DEFAULT_RETRY_DELAYS_MS = [250, 800];
const RECOVERY_RETRY_DELAYS_MS = [0, 1_500];

const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** True for the errors browsers and bundlers raise when a module chunk cannot be fetched. */
export const isChunkLoadError = (error: unknown): boolean => {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk \S+ failed|Loading CSS chunk|Unable to preload/i.test(message);
};

/**
 * Runs `factory`, retrying a rejected import a couple of times before giving up.
 * When it still fails and `recover` returns true (a recovery such as a page
 * reload is now in flight) the returned promise never settles, so the caller
 * keeps its loading state instead of flashing an error.
 */
export async function loadModuleWithRetry<T>(
  factory: () => Promise<T>,
  recover?: (error: unknown) => boolean,
  retryDelaysMs: number[] = DEFAULT_RETRY_DELAYS_MS,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    try {
      return await factory();
    } catch (error) {
      lastError = error;
      const wait = retryDelaysMs[attempt];
      if (wait !== undefined) await sleep(wait);
    }
  }
  if (recover?.(lastError)) return new Promise<T>(() => {});
  throw lastError;
}

/**
 * Drops every service-worker cache so the next fetch of a chunk is forced to go
 * to the network instead of being served from a stale precache. Best-effort:
 * Cache Storage may be unavailable (private mode) or blocked.
 */
const purgeStaleCaches = async () => {
  if (typeof caches === "undefined") return;
  try {
    const keys = await caches.keys();
    await Promise.all(keys.map((key) => caches.delete(key)));
  } catch {
    // Ignore — recovery continues even if the cache could not be cleared.
  }
};

/** Asks an installed service worker to check for a newer build. Best-effort. */
const requestServiceWorkerUpdate = () => {
  if (typeof navigator === "undefined" || !navigator.serviceWorker) return;
  void navigator.serviceWorker
    .getRegistration()
    .then((registration) => registration?.update())
    .catch(() => {
      // No registration (SW disabled) or update failed; best-effort only.
    });
};

/** `React.lazy`, but a failed import retries and a missing chunk recovers in place without reloading. */
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await loadModuleWithRetry(factory);
    } catch (error) {
      if (!isChunkLoadError(error)) throw error;
      // Soft recovery: clear stale caches, nudge the service worker and retry the
      // import in place. Never reboots the page.
      await purgeStaleCaches();
      requestServiceWorkerUpdate();
      return loadModuleWithRetry(factory, undefined, RECOVERY_RETRY_DELAYS_MS);
    }
  });
}
