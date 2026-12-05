import { lazy, type ComponentType, type LazyExoticComponent } from "react";

/**
 * Chunk-load recovery for lazily imported desk components.
 *
 * Every portal desk is declared as `lazy(() => import("@/components/..."))`.
 * React caches the promise a `lazy` factory settles on, so once a dynamic import
 * rejects the component stays broken for the rest of the page's life — the user
 * sees "This … workspace could not be displayed" and only a full reload clears it.
 *
 * That rejection is almost always a chunk the browser can no longer fetch: just
 * after a deploy the running page still references the previous build's hashed
 * filenames, which now 404. The recovery is to (a) retry the import so a purely
 * transient network blip is absorbed in place, and (b) when the failure still
 * looks like a missing chunk, reload once so the browser picks up the current
 * `index.html` and its new hashes.
 */

const DEFAULT_RETRY_DELAYS_MS = [250, 800];
const RELOAD_GUARD_STORAGE_KEY = "wisebond:chunk-reload-at";
const RELOAD_GUARD_WINDOW_MS = 15_000;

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

/** Reloads the page at most once per guard window so a genuinely broken chunk cannot loop. */
export const reloadOnceForFreshChunks = (): boolean => {
  const now = Date.now();
  try {
    const previous = Number(window.sessionStorage.getItem(RELOAD_GUARD_STORAGE_KEY) || 0);
    if (Number.isFinite(previous) && previous > 0 && now - previous < RELOAD_GUARD_WINDOW_MS) return false;
    window.sessionStorage.setItem(RELOAD_GUARD_STORAGE_KEY, String(now));
  } catch {
    // Storage blocked (hardened private mode): fall back to a per-load guard so
    // we still reload once rather than looping on a broken chunk.
    const globalKey = "__wisebondChunkReload";
    const scope = window as unknown as Record<string, unknown>;
    if (scope[globalKey]) return false;
    scope[globalKey] = true;
  }
  window.location.reload();
  return true;
};

/** `React.lazy`, but a failed import retries and, if the chunk is genuinely gone, reloads once. */
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(() =>
    loadModuleWithRetry(factory, (error) => isChunkLoadError(error) && reloadOnceForFreshChunks()),
  );
}
