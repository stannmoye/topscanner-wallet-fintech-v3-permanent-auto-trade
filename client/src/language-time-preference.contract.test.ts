import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { languageForCountry } from "@shared/region-language";

// The customer "Language & time" menu must let a customer set the interface
// language (auto-translated on the whole site and kept after sign-out) and the
// country time zone, with a reset back to the English / device defaults. New
// languages are added only when absent, right-to-left scripts mirror the
// layout, and the visitor's region may pick a starting language on first visit.

const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const main = readFileSync(new URL("./main.tsx", import.meta.url), "utf8");
const panel = readFileSync(new URL("./components/CustomerLanguageTimezonePanel.tsx", import.meta.url), "utf8");
const languages = readFileSync(new URL("./i18n/languages.ts", import.meta.url), "utf8");
const provider = readFileSync(new URL("./i18n/LanguageProvider.tsx", import.meta.url), "utf8");
const server = readFileSync(new URL("../../server/_core/index.ts", import.meta.url), "utf8");
const rtl = readFileSync(new URL("./rtl.css", import.meta.url), "utf8");
const css = readFileSync(new URL("./customer-reference.css", import.meta.url), "utf8");

describe("language & time preference wiring", () => {
  it("renders the dedicated panel for the language-region menu item", () => {
    expect(app).toContain('isLanguageRegion=item.id==="language-region"');
    expect(app).toContain("CustomerLanguageTimezonePanel");
  });

  it("mounts the language provider around the whole application", () => {
    expect(main).toContain("LanguageProvider");
    expect(main).toMatch(/<LanguageProvider>[\s\S]*?<App \/>[\s\S]*?<\/LanguageProvider>/);
  });

  it("offers twenty-five languages with English as the default", () => {
    expect(languages).toContain('export const DEFAULT_LANGUAGE = "en"');
    const count = (languages.match(/\{ code: "/g) || []).length;
    expect(count).toBe(25);
  });

  it("adds the requested languages that were not already present", () => {
    for (const code of ["ar", "fa", "id", "ur", "bn", "vi", "pa", "zh-TW", "th", "fil", "ms", "ta", "nl"]) {
      expect(languages).toContain(`code: "${code}"`);
    }
    // Already present — must not be duplicated.
    expect((languages.match(/code: "tr"/g) || []).length).toBe(1);
    expect((languages.match(/code: "hi"/g) || []).length).toBe(1);
    expect((languages.match(/code: "zh-CN"/g) || []).length).toBe(1);
  });

  it("marks right-to-left scripts and mirrors the document direction", () => {
    expect(languages).toContain("rtl: true");
    expect(provider).toContain("document.documentElement.dir = directionFor(language)");
    expect(main).toContain('import "./rtl.css"');
    expect(rtl).toContain('[dir="rtl"]');
  });

  it("auto-detects the language from the visitor region on first visit only", () => {
    expect(server).toContain('app.get("/api/region"');
    expect(server).toContain("languageForCountry(country)");
    expect(provider).toContain('fetch("/api/region"');
    expect(provider).toContain("hasChosen");
    expect(provider).toContain("if (hasChosen) return;");
  });

  it("maps only the agreed region exceptions, everything else to English", () => {
    expect(languageForCountry("CN")).toBe("zh-CN");
    expect(languageForCountry("TW")).toBe("zh-TW");
    expect(languageForCountry("HK")).toBe("zh-TW");
    expect(languageForCountry("MO")).toBe("zh-TW");
    expect(languageForCountry("SA")).toBe("ar");
    expect(languageForCountry("QA")).toBe("ar");
    expect(languageForCountry("AE")).toBe("ar");
    expect(languageForCountry("BN")).toBe("id");
    expect(languageForCountry("MY")).toBe("ms");
    expect(languageForCountry("TH")).toBe("th");
    expect(languageForCountry("PH")).toBe("fil");
    expect(languageForCountry("LK")).toBe("ta");
    expect(languageForCountry("NL")).toBe("nl");
    expect(languageForCountry("RU")).toBe("ru");
    expect(languageForCountry("JP")).toBe("ja");
    expect(languageForCountry("US")).toBe("en");
    expect(languageForCountry("FR")).toBe("en");
    expect(languageForCountry("IN")).toBe("en");
    expect(languageForCountry(null)).toBe("en");
  });

  it("builds a country time zone picker with flag, offset and country name", () => {
    expect(panel).toContain("TIMEZONE_ENTRIES");
    expect(panel).toContain("timezoneOffsetLabel");
    expect(panel).toContain("flagFor");
    expect(panel).toContain("optgroup");
  });

  it("resets language and time zone to their defaults", () => {
    expect(panel).toContain("resetLanguage");
    expect(panel).toContain("Reset to English");
    expect(panel).toContain("clearStoredTimezone");
  });

  it("ships styles for the panel", () => {
    expect(css).toContain(".language-time-panel");
    expect(css).toContain(".language-time-preview");
  });
});
