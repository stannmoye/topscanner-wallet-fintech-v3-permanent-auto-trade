import { trpc } from "@/lib/trpc";
import { Suspense } from "react";
import { lazyWithRetry as lazy } from "@/lib/lazy-with-retry";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
const App = lazy(() => import("./App"));
import { ThemeProvider } from "./contexts/ThemeContext";
import { readLastKnownTheme } from "./contexts/theme-storage";
import { LanguageProvider } from "./i18n/LanguageProvider";
import PortalRenderBoundary from "./components/PortalRenderBoundary";
import { MotionFeedbackProvider } from "./components/MotionFeedback";
import { enablePullToRefresh, registerServiceWorker } from "./lib/pwa";
import "./index.css";
import "./design-system.css";
import "./theme-system.css";
import "./portal-design-pass4.css";
import "./portal-render-recovery.css";
import "./clean-light-theme.css";
import "./rtl.css";
import "./container-separation.css";

// Explicit cache policy instead of the library defaults. Live screens already
// poll on their own visibility-aware cadence, so:
//  - `staleTime` stops every remount/navigation from re-fetching an identical
//    payload within a few seconds (the customer poll floor is 5s);
//  - `gcTime` keeps the cache bounded — the default is five minutes, which
//    retains every menu payload long after the user has moved on;
//  - `refetchOnWindowFocus` is off because main.tsx already refreshes the stale
//    active desk queries the moment the tab becomes visible again below, so the
//    default focus refetch would double-fetch every menu.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5_000,
      gcTime: 2 * 60_000,
      refetchOnWindowFocus: false,
    },
  },
});

const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof Error)) return;
  if (!/UNAUTHORIZED|Authentication required|Session has been revoked/i.test(error.message)) return;
  const current = window.location.pathname;
  // Item 49: only the console's own path prefix maps to the administrator sign-in.
  // "/admin" is deliberately not aliased here, so probing it cannot reveal the
  // console location.
  const target = current.startsWith("/ops-console")
    ? "/ops-console-7f3a"
    : "/customer";
  if (current !== target) window.location.assign(target);
};

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.query.state.error;
    console.error("[API Query Error]", error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.mutation.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Mutation Error]", error);
  }
});

// Item 38: bring the live desk data up to date the moment the tab becomes
// visible again, instead of waiting for the next polling interval. Polling
// itself is paused while the tab is hidden (see visibility-aware-polling.ts).
//
// Deliberately NOT a blanket refetch of every active query: refetching the
// session query on every tab return re-ran the customer auth gate and, on a
// transient blip, flashed the sign-in screen — the "session keeps refreshing"
// experience. Only stale desk queries are refreshed here; the auth gate and the
// per-query polling cadence own their own revalidation.
const refreshLiveQueries = () => {
  void queryClient.refetchQueries({
    type: "active",
    stale: true,
    predicate: (query) => {
      const path = query.queryKey[0];
      return !(Array.isArray(path) && path[0] === "auth" && path[1] === "me");
    },
  });
};

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      refreshLiveQueries();
    }
  });
}

/**
 * Friendly, retryable error surfaced when the API gateway returns the SPA's
 * HTML shell instead of JSON. This happens during server restarts, deployments
 * or reverse-proxy failover, when `/api/trpc/*` is temporarily served by the
 * static-file fallback. Without this guard the tRPC client throws a raw
 * "Unexpected token '<', \"<!DOCTYPE\"..." parse error that leaks into the UI.
 */
class TransientApiError extends Error {
  constructor() {
    super("Service is reconnecting…");
    this.name = "TransientApiError";
  }
}

/** Returns true when a response body is the SPA HTML shell rather than JSON. */
const isHtmlShell = (body: string) => body.trimStart().startsWith("<");

const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      headers() { return {}; },
      fetch(input, init) {
        return globalThis.fetch(input, {
          ...(init ?? {}),
          credentials: "include",
        }).then(async (response) => {
          const contentType = response.headers.get("content-type") || "";
          // The tRPC middleware always returns application/json. Any other
          // content type (text/html, text/plain, empty) means the request did
          // not reach the tRPC handler — treat it as a transient outage.
          if (!contentType.includes("application/json")) {
            const body = await response.text().catch(() => "");
            if (isHtmlShell(body) || !contentType.includes("json")) {
              throw new TransientApiError();
            }
          }
          return response;
        }).catch((error) => {
          // Network failures and non-JSON responses are transient and
          // auto-retried by react-query. Hide the raw technical message.
          if (error instanceof TransientApiError) throw error;
          throw new TransientApiError();
        });
      },
    }),
  ],
});

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Missing application root element");

const renderApp = () => createRoot(rootElement).render(
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme={readLastKnownTheme()} switchable>
        <MotionFeedbackProvider>
          <LanguageProvider>
            <PortalRenderBoundary portal="application">
              <Suspense fallback={<div role="status" aria-live="polite">Loading Arbitrade workspace…</div>}>
                <App />
              </Suspense>
            </PortalRenderBoundary>
          </LanguageProvider>
        </MotionFeedbackProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </trpc.Provider>
);

// Customer-only styles stay split out of the initial admin/landing payload.
// Start fetching them before mounting, but NEVER gate React startup on stylesheet
// chunks: a slow or stalled CSS request must not leave the customer route as a
// blank background with an empty #root. The current styles apply as soon as each
// CSS chunk is ready; if one fails, the app still renders with the base design.
if (window.location.pathname.startsWith("/customer")) {
  // Aurora Modern and Emerald Finance are faithful recolour twins of the Gold
  // Luxe design layer (identical structure/features, only the theme colour
  // changed) and weigh ~220 KB each. At most one can be active, so its dedicated
  // sheet is fetched on demand — at first paint, and again whenever the applied
  // theme changes — instead of downloading both layers on every /customer visit.
  const ensureThemeTwin = async (theme: string | undefined) => {
    if (theme === "aurora-modern") {
      await import("./aurora-modern-theme.css");
    } else if (theme === "emerald-finance") {
      await import("./emerald-finance-theme.css");
    }
  };

  // React only writes `data-arb-theme` once the role and the published policy
  // resolve, and that can be a different (possibly twin) theme from the
  // first-paint seed. Watch the attribute so a customer theme switch still pulls
  // the matching layer without a reload. Installed synchronously here, before
  // React mounts below, so no applied theme is missed.
  new MutationObserver(() => {
    void ensureThemeTwin(document.documentElement.dataset.arbTheme);
  }).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-arb-theme"],
  });

  void (async () => {
    // Keep the Gold theme stylesheet off admin and public routes. Load it
    // before customer-only overrides so the final customer paint layer wins.
    // Gold Luxe, the customer reference geometry and the shared customer
    // overrides are the paint baseline every customer theme sits on, so they
    // always load; only the active twin layer above is conditional.
    await import("./gold-luxe-theme.css");
    await import("./customer-reference.css");
    await import("./customer-theme-overrides.css");
    await ensureThemeTwin(document.documentElement.dataset.arbTheme || readLastKnownTheme());
    // Living-bull hero prototype (gold-luxe only). Loaded last so its composed
    // bull transform wins the cascade over the theme layers above.
    await import("./bull-life.css");
  })().catch((error) => {
    console.error("[Customer styles] Unable to load customer theme styles", error);
  });
}

// First-party visitor analytics: fire one same-origin page-view per app load so
// the administrator dashboard can report total visits and distinct daily
// visitors. Deliberately best-effort — a tracking failure must never affect the
// page, so every branch swallows errors.
if (typeof window !== "undefined") {
  const visitPath = window.location.pathname + window.location.search;
  const visitUrl = `/api/analytics/visit?path=${encodeURIComponent(visitPath)}`;
  try {
    if (typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon(visitUrl, new Blob([], { type: "text/plain" }));
    } else {
      void fetch(visitUrl, { method: "GET", credentials: "include", keepalive: true }).catch(() => {});
    }
  } catch {
    // Tracking is optional; ignore any beacon failure.
  }
}

// Item 20 (PWA): install the app-shell service worker (production only) and
// enable the mobile pull-to-refresh gesture. Pull-to-refresh refreshes the live
// desk queries (never the session query), matching the visibility-change
// behaviour above, so a reconnect or a pull always shows live data without
// re-running the auth gate. Both are best-effort and never block or break
// startup.
registerServiceWorker();
enablePullToRefresh(() => {
  refreshLiveQueries();
});

renderApp();
