import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const manifest = JSON.parse(
  readFileSync(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"),
) as {
  name: string;
  short_name: string;
  start_url: string;
  scope: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: Array<{ src: string; purpose?: string }>;
};

const sw = readFileSync(new URL("../public/sw.js", import.meta.url), "utf8");
const offline = readFileSync(new URL("../public/offline.html", import.meta.url), "utf8");
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const mainTsx = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
const pwaTs = readFileSync(new URL("./lib/pwa.ts", import.meta.url), "utf8");

describe("PWA installability (item 20)", () => {
  it("ships an installable manifest pointing at the customer workspace", () => {
    expect(manifest.name).toContain("Arbitrade");
    expect(manifest.short_name).toBe("Arbitrade");
    expect(manifest.start_url).toBe("/customer");
    expect(manifest.scope).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.theme_color).toBe("#0b1422");
    expect(manifest.background_color).toBe("#0b1422");
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);
    expect(manifest.icons.every((icon) => icon.src === "/arbitrade-mark.svg")).toBe(true);
    expect(manifest.icons.some((icon) => icon.purpose === "maskable")).toBe(true);
  });

  it("links the manifest and mobile chrome into the document head", () => {
    expect(indexHtml).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(indexHtml).toContain('name="theme-color" content="#0b1422"');
    expect(indexHtml).toContain("viewport-fit=cover");
    expect(indexHtml).toContain('name="apple-mobile-web-app-capable" content="yes"');
    expect(indexHtml).toContain('name="apple-mobile-web-app-title" content="Arbitrade"');
    // The first-paint theme seeding must still run before the app bundle.
    expect(indexHtml.indexOf("document.documentElement")).toBeLessThan(
      indexHtml.indexOf("/src/main.tsx"),
    );
  });
});

describe("app-shell service worker (item 20)", () => {
  it("pre-caches an offline shell and is versioned", () => {
    expect(sw).toContain('const CACHE_VERSION = "arbitrade-shell-v1";');
    expect(sw).toContain('const OFFLINE_URL = "/offline.html";');
    expect(sw).toContain('"/offline.html"');
    expect(sw).toContain('self.addEventListener("install"');
    expect(sw).toContain('self.addEventListener("activate"');
    expect(sw).toContain("await self.clients.claim();");
    expect(offline).toContain("You're offline");
  });

  it("never intercepts or caches API traffic", () => {
    expect(sw).toContain('if (url.pathname.startsWith("/api/")) return true;');
    expect(sw).toContain("if (isBypassed(request)) return;");
  });

  it("serves navigations network-first with the offline fallback", () => {
    expect(sw).toContain('if (request.mode === "navigate")');
    expect(sw).toContain("cache.match(OFFLINE_URL)");
  });
});

describe("PWA client helpers (item 20)", () => {
  it("registers the service worker in production only", () => {
    expect(pwaTs).toContain('"serviceWorker" in navigator');
    expect(pwaTs).toContain("if (!import.meta.env.PROD) return;");
    expect(pwaTs).toContain('navigator.serviceWorker.register("/sw.js", { scope: "/" })');
  });

  it("exposes reduced-motion-aware haptics", () => {
    expect(pwaTs).toContain("export function haptic(");
    expect(pwaTs).toContain("navigator.vibrate(pattern)");
    expect(pwaTs).toContain('window.matchMedia("(prefers-reduced-motion: reduce)").matches');
  });

  it("provides a disposable pull-to-refresh gesture", () => {
    expect(pwaTs).toContain("export function enablePullToRefresh(onRefresh: () => void): () => void {");
    expect(pwaTs).toContain('window.addEventListener("touchstart", onTouchStart, { passive: true });');
    expect(pwaTs).toContain("window.scrollY > 0");
  });

  it("wires the helpers into the app entry before mounting", () => {
    expect(mainTsx).toContain(
      'import { enablePullToRefresh, registerServiceWorker } from "./lib/pwa";',
    );
    expect(mainTsx).toContain("registerServiceWorker();");
    expect(mainTsx).toContain("enablePullToRefresh(() => {");
    expect(mainTsx).toContain("refreshLiveQueries()");
    expect(mainTsx).toContain("queryClient.refetchQueries({");
    expect(mainTsx).toContain("renderApp();");
  });
});
