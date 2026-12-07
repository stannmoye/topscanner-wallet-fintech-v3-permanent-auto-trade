/*
 * Item 20 — PWA + mobile-first hardening helpers.
 *
 * Three small, best-effort capabilities consumed once from client/src/main.tsx:
 *   - registerServiceWorker(): installs the app-shell service worker in
 *     production builds only (never in dev, where it would fight Vite's HMR).
 *   - haptic(): fires a short vibration on supported devices, suppressed when
 *     the user prefers reduced motion.
 *   - enablePullToRefresh(): a conservative downward-drag gesture that only
 *     arms at the very top of the page and calls back once released past the
 *     threshold. Returns a dispose function.
 *
 * Everything is guarded so an unsupported browser or a blocked API is a silent
 * no-op and can never break app startup.
 */

/** Registers /sw.js in production. Safe to call on every page load. */
export function registerServiceWorker(): void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  if (!import.meta.env.PROD) return;
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error) => {
      console.warn("[PWA] Service worker registration failed", error);
    });
  });
}

/** Returns true when the visitor asked for reduced motion. */
function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
}

/**
 * Fires a brief haptic pulse. `pattern` follows the Vibration API (ms, or an
 * array of on/off durations). No-op when unsupported or reduced motion is set.
 */
export function haptic(pattern: number | number[] = 12): void {
  if (prefersReducedMotion()) return;
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {
    /* Haptics are optional; ignore any device rejection. */
  }
}

const PULL_THRESHOLD = 72;
const PULL_RESISTANCE = 0.5;

/**
 * Wires a mobile pull-to-refresh gesture. Only engages when the page is
 * scrolled to the very top and the first touch moves downward, so normal
 * scrolling, input focus and horizontal swipes are unaffected. `onRefresh`
 * runs once per completed gesture with a small haptic tick.
 */
export function enablePullToRefresh(onRefresh: () => void): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  if (!("ontouchstart" in window)) return () => {};

  let startY = 0;
  let pulling = false;
  let indicator: HTMLDivElement | null = null;

  const ensureIndicator = (): HTMLDivElement => {
    if (indicator && indicator.isConnected) return indicator;
    indicator = document.createElement("div");
    indicator.className = "pwa-pull-indicator";
    indicator.setAttribute("role", "status");
    indicator.setAttribute("aria-hidden", "true");
    indicator.textContent = "Pull to refresh";
    document.body.appendChild(indicator);
    return indicator;
  };

  const onTouchStart = (event: TouchEvent) => {
    if (window.scrollY > 0 || event.touches.length !== 1) return;
    startY = event.touches[0].clientY;
    pulling = true;
  };

  const onTouchMove = (event: TouchEvent) => {
    if (!pulling) return;
    const delta = event.touches[0].clientY - startY;
    if (delta <= 0) {
      pulling = false;
      if (indicator) indicator.style.transform = "translate(-50%, -120%)";
      return;
    }
    const distance = Math.min(delta * PULL_RESISTANCE, PULL_THRESHOLD + 24);
    const node = ensureIndicator();
    node.textContent = distance >= PULL_THRESHOLD ? "Release to refresh" : "Pull to refresh";
    node.style.transform = `translate(-50%, ${Math.max(0, distance - 40)}px)`;
    node.dataset.armed = distance >= PULL_THRESHOLD ? "true" : "false";
  };

  const onTouchEnd = () => {
    if (!pulling) return;
    pulling = false;
    const node = indicator;
    if (node && node.dataset.armed === "true") {
      haptic(14);
      node.textContent = "Refreshing…";
      node.dataset.armed = "false";
      try {
        onRefresh();
      } catch {
        /* Refresh callbacks are best-effort. */
      }
    }
    if (node) node.style.transform = "translate(-50%, -120%)";
  };

  window.addEventListener("touchstart", onTouchStart, { passive: true });
  window.addEventListener("touchmove", onTouchMove, { passive: true });
  window.addEventListener("touchend", onTouchEnd, { passive: true });
  window.addEventListener("touchcancel", onTouchEnd, { passive: true });

  return () => {
    window.removeEventListener("touchstart", onTouchStart);
    window.removeEventListener("touchmove", onTouchMove);
    window.removeEventListener("touchend", onTouchEnd);
    window.removeEventListener("touchcancel", onTouchEnd);
    if (indicator && indicator.isConnected) indicator.remove();
  };
}
