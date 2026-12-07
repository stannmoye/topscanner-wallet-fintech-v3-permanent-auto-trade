/*
 * Arbitrade service worker — item 20 (PWA + mobile-first hardening).
 *
 * Scope is intentionally small and safe:
 *   - Pre-cache only the installable app shell (the SPA HTML, the manifest, the
 *     offline fallback and the app mark). Nothing account-specific is cached.
 *   - Navigation requests are network-first with a cached-shell fallback, so a
 *     fresh deploy is always picked up while the app still opens offline.
 *   - Same-origin static assets are cache-first (they are content-hashed by
 *     Vite), so repeat loads are fast and offline-safe.
 *   - Requests to the API (`/api/*`) are NEVER intercepted or cached. Auth,
 *     ledger and trade data must always come from the network; a stale
 *     response here would be wrong.
 *
 * Bump CACHE_VERSION on any change to the shell so old caches are evicted.
 */
const CACHE_VERSION = "arbitrade-shell-v1";
const PRECACHE_URLS = ["/", "/manifest.webmanifest", "/offline.html", "/arbitrade-mark.svg"];
const OFFLINE_URL = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      // Best-effort: a single failing asset must not abort the whole install.
      await Promise.all(
        PRECACHE_URLS.map((url) =>
          cache.add(new Request(url, { cache: "reload" })).catch(() => undefined),
        ),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

/** True for requests we must never touch (API, cross-origin, non-GET). */
function isBypassed(request) {
  if (request.method !== "GET") return true;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return true;
  if (url.pathname.startsWith("/api/")) return true;
  return false;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (isBypassed(request)) return;

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const network = await fetch(request);
          const cache = await caches.open(CACHE_VERSION);
          cache.put("/", network.clone()).catch(() => undefined);
          return network;
        } catch {
          const cache = await caches.open(CACHE_VERSION);
          return (
            (await cache.match(OFFLINE_URL)) ||
            (await cache.match("/")) ||
            new Response("Offline", { status: 503, statusText: "Offline" })
          );
        }
      })(),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const network = await fetch(request);
        if (network && network.status === 200 && network.type === "basic") {
          cache.put(request, network.clone()).catch(() => undefined);
        }
        return network;
      } catch (error) {
        if (cached) return cached;
        throw error;
      }
    })(),
  );
});
