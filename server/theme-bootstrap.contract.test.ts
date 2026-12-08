import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
  LAST_APPLIED_THEME_STORAGE_KEY,
  readLastKnownTheme,
} from "../client/src/contexts/theme-storage";

const indexHtml = readFileSync(new URL("../client/index.html", import.meta.url), "utf8");
const mainTsx = readFileSync(new URL("../client/src/main.tsx", import.meta.url), "utf8");
const themeContext = readFileSync(new URL("../client/src/contexts/ThemeContext.tsx", import.meta.url), "utf8");
const themeStorage = readFileSync(new URL("../client/src/contexts/theme-storage.ts", import.meta.url), "utf8");

const globalRecord = globalThis as { window?: unknown };
const originalWindow = globalRecord.window;

function stubLocalStorage(entries: Record<string, string>): void {
  const store = new Map(Object.entries(entries));
  const localStorage = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
  };
  globalRecord.window = { localStorage };
}

afterEach(() => {
  if (originalWindow === undefined) delete globalRecord.window;
  else globalRecord.window = originalWindow;
});

describe("theme first-paint seeding", () => {
  it("prefers the last applied theme recorded by the provider", () => {
    stubLocalStorage({
      [LAST_APPLIED_THEME_STORAGE_KEY]: "midnight-premium",
      "arbitrade-theme": "clean-light",
    });
    expect(readLastKnownTheme()).toBe("midnight-premium");
  });

  it("falls back to a role or account scoped preference when no last-applied hint exists", () => {
    stubLocalStorage({ "arbitrade-theme-v2:user:42": "gold-luxe" });
    expect(readLastKnownTheme()).toBe("gold-luxe");
  });

  it("ignores unknown stored values and uses the caller fallback", () => {
    stubLocalStorage({
      [LAST_APPLIED_THEME_STORAGE_KEY]: "not-a-theme",
      "arbitrade-theme": "bogus",
    });
    expect(readLastKnownTheme("emerald-finance")).toBe("emerald-finance");
    expect(readLastKnownTheme()).toBe("original");
  });

  it("never reads an unrelated storage key", () => {
    stubLocalStorage({ "unrelated-key": "gold-luxe" });
    expect(readLastKnownTheme()).toBe("original");
  });

  it("seeds the theme before the app bundle and reuses it as the provider default", () => {
    expect(indexHtml).toContain("arbitrade-theme-last");
    expect(indexHtml.indexOf("document.documentElement")).toBeGreaterThan(-1);
    expect(indexHtml.indexOf("document.documentElement")).toBeLessThan(indexHtml.indexOf("/src/main.tsx"));
    expect(mainTsx).toContain("defaultTheme={readLastKnownTheme()}");
    expect(themeStorage).toContain("export function readLastKnownTheme");
    expect(themeContext).toContain("window.localStorage.setItem(LAST_APPLIED_THEME_STORAGE_KEY, effectiveTheme)");
  });
});
