/**
 * Region → interface-language defaults.
 *
 * Only a small, explicitly agreed set of regions auto-selects a non-English
 * language; every other country falls back to English. The client applies a
 * mapping here only on a customer's first visit — an explicit language choice
 * always wins (see `LanguageProvider`).
 *
 * Dependency-free so it can be imported by both the server and the Vite client.
 */

/** Language shown when a region has no explicit mapping. */
export const REGION_LANGUAGE_DEFAULT = "en";

/**
 * Country (ISO 3166-1 alpha-2) → interface language code. The codes on the
 * right match `SUPPORTED_LANGUAGES` in the client i18n catalogue.
 */
export const REGION_LANGUAGE_MAP: Readonly<Record<string, string>> = Object.freeze({
  // Chinese (Simplified)
  CN: "zh-CN",
  // Chinese (Traditional) — Taiwan, Hong Kong, Macau
  TW: "zh-TW",
  HK: "zh-TW",
  MO: "zh-TW",
  // Arabic
  SA: "ar",
  QA: "ar",
  AE: "ar",
  // Brunei is Malay-speaking; Indonesian is the closest supported language.
  BN: "id",
  // Malay — Malaysia
  MY: "ms",
  // Thai, Filipino, Tamil, Dutch
  TH: "th",
  PH: "fil",
  LK: "ta",
  NL: "nl",
  // Russian
  RU: "ru",
  // Japanese
  JP: "ja",
});

/** Normalise a country code to upper-case alpha-2, or return null. */
export function normalizeCountryCode(value: string | null | undefined): string | null {
  const code = String(value ?? "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}

/** The interface-language code for a country, defaulting to English. */
export function languageForCountry(country: string | null | undefined): string {
  const code = normalizeCountryCode(country);
  if (!code) return REGION_LANGUAGE_DEFAULT;
  return REGION_LANGUAGE_MAP[code] || REGION_LANGUAGE_DEFAULT;
}
