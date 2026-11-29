import type { TenderSourceKind } from "./provider";

/**
 * Tender Bid — source registry.
 *
 * The canonical, code-owned catalogue of tender sources. `drizzle/0125_tender_bid.sql`
 * seeds `tender_sources` from this list on migration; at runtime each row is
 * administrator-controlled (enabled/disabled, health). Keep this list and the
 * seed in the migration in lockstep — `tender-stage1.contract.test.ts` asserts
 * they match.
 *
 * The country entries are the primary national source per country: 14 of the
 * original 23, plus 11 of the 27 added in stage 8, plus the 10 EU/EEA countries
 * added in stage 9 — 35 in total. The 25 national portals that exposed no usable
 * API/feed and never produced a tender were removed (their rows are deleted by
 * `drizzle/0130_tender_source_cleanup.sql`), so the catalogue only lists sources
 * that can actually deliver tenders. Where an EU/EEA country's own portal
 * exposes no usable API, its row is served by the shared per-country EU TED
 * adapter, which reads the same official EU feed filtered to that buyer country.
 * The supranational entries are additional private/development-bank feeds that
 * cover many of the same countries and act as a resilient fallback.
 */
export type TenderSourceDefinition = {
  /** Stable registry key, unique across the catalogue. */
  key: string;
  label: string;
  /** ISO 3166-1 alpha-2, or "" for supranational sources. */
  countryCode: string;
  kind: TenderSourceKind;
  /** Provider implementation name (see `TenderProvider.key` of the adapter). */
  adapter: string;
};

/** The national sources — one primary source per covered country (35 total). */
export const TENDER_COUNTRY_SOURCES: readonly TenderSourceDefinition[] = [
  { key: "sam_gov", label: "SAM.gov Get Opportunities (United States)", countryCode: "US", kind: "government", adapter: "sam_gov" },
  { key: "uk_find_a_tender", label: "Find a Tender (United Kingdom)", countryCode: "GB", kind: "government", adapter: "find_a_tender" },
  { key: "canada_buys", label: "CanadaBuys (Canada)", countryCode: "CA", kind: "government", adapter: "canada_buys" },
  { key: "de_oeffentlichevergabe", label: "oeffentlichevergabe.de (Germany)", countryCode: "DE", kind: "government", adapter: "oeffentlichevergabe" },
  { key: "fr_boamp", label: "BOAMP / PLACE (France)", countryCode: "FR", kind: "government", adapter: "boamp" },
  { key: "nl_tenderned", label: "TenderNed (Netherlands)", countryCode: "NL", kind: "government", adapter: "tenderned" },
  { key: "es_placsp", label: "Plataforma de Contratacion del Sector Publico (Spain)", countryCode: "ES", kind: "government", adapter: "placsp" },
  { key: "pl_ezamowienia", label: "e-Zamowienia (Poland)", countryCode: "PL", kind: "government", adapter: "ezamowienia" },
  { key: "dk_udbud", label: "udbud.dk (Denmark)", countryCode: "DK", kind: "government", adapter: "udbud" },
  { key: "ch_simap", label: "simap.ch (Switzerland)", countryCode: "CH", kind: "government", adapter: "simap" },
  { key: "au_austender", label: "AusTender (Australia)", countryCode: "AU", kind: "government", adapter: "austender" },
  { key: "ke_ppip", label: "PPIP / e-GP (Kenya)", countryCode: "KE", kind: "government", adapter: "ppip" },
  { key: "za_etenders", label: "eTenders National Treasury (South Africa)", countryCode: "ZA", kind: "government", adapter: "za_etenders" },
  { key: "gh_ghaneps", label: "GHANEPS (Ghana)", countryCode: "GH", kind: "government", adapter: "ghaneps" },
  { key: "ua_prozorro", label: "Prozorro (Ukraine)", countryCode: "UA", kind: "government", adapter: "prozorro" },
  { key: "br_pncp", label: "PNCP Portal Nacional de Contratacoes Publicas (Brazil)", countryCode: "BR", kind: "government", adapter: "pncp" },
  { key: "cl_mercado_publico", label: "Mercado Publico (Chile)", countryCode: "CL", kind: "government", adapter: "mercado_publico" },
  { key: "co_secop_ii", label: "SECOP II (Colombia)", countryCode: "CO", kind: "government", adapter: "secop_ii" },
  { key: "kr_koneps", label: "KONEPS / nara-jangteo (South Korea)", countryCode: "KR", kind: "government", adapter: "koneps" },
  { key: "kz_goszakup", label: "Goszakup (Kazakhstan)", countryCode: "KZ", kind: "government", adapter: "goszakup" },
  { key: "jp_kkj", label: "Kokusai Chotatsu Joho (KKJ, Japan)", countryCode: "JP", kind: "government", adapter: "kkj" },
  { key: "ph_philgeps", label: "PhilGEPS (Philippines)", countryCode: "PH", kind: "government", adapter: "philgeps" },
  { key: "vn_muasamcong", label: "MuaSamCong (Vietnam)", countryCode: "VN", kind: "government", adapter: "muasamcong" },
  { key: "bd_eprocure", label: "e-Procurement (Bangladesh)", countryCode: "BD", kind: "government", adapter: "eprocure_bd" },
  { key: "pk_epms", label: "EPMS / PPRA (Pakistan)", countryCode: "PK", kind: "government", adapter: "pakistan_epms" },
  { key: "at_ted", label: "EU TED (Austria)", countryCode: "AT", kind: "government", adapter: "ted_country" },
  { key: "se_ted", label: "EU TED (Sweden)", countryCode: "SE", kind: "government", adapter: "ted_country" },
  { key: "pt_ted", label: "EU TED (Portugal)", countryCode: "PT", kind: "government", adapter: "ted_country" },
  { key: "gr_ted", label: "EU TED (Greece)", countryCode: "GR", kind: "government", adapter: "ted_country" },
  { key: "cz_ted", label: "EU TED (Czechia)", countryCode: "CZ", kind: "government", adapter: "ted_country" },
  { key: "sk_ted", label: "EU TED (Slovakia)", countryCode: "SK", kind: "government", adapter: "ted_country" },
  { key: "hu_ted", label: "EU TED (Hungary)", countryCode: "HU", kind: "government", adapter: "ted_country" },
  { key: "ro_ted", label: "EU TED (Romania)", countryCode: "RO", kind: "government", adapter: "ted_country" },
  { key: "bg_ted", label: "EU TED (Bulgaria)", countryCode: "BG", kind: "government", adapter: "ted_country" },
  { key: "hr_ted", label: "EU TED (Croatia)", countryCode: "HR", kind: "government", adapter: "ted_country" },
];

/** Additional supranational/private feeds used as resilient fallbacks. */
export const TENDER_SUPRANATIONAL_SOURCES: readonly TenderSourceDefinition[] = [
  { key: "eu_ted", label: "EU TED (Europe)", countryCode: "", kind: "private", adapter: "ted" },
  { key: "world_bank", label: "World Bank procurement (supranational)", countryCode: "", kind: "private", adapter: "world_bank" },
];

/** The complete source catalogue seeded into `tender_sources`. */
export const TENDER_SOURCES: readonly TenderSourceDefinition[] = [
  ...TENDER_COUNTRY_SOURCES,
  ...TENDER_SUPRANATIONAL_SOURCES,
];

/** Look up a source definition by its registry key. */
export function getTenderSource(key: string): TenderSourceDefinition | undefined {
  return TENDER_SOURCES.find((source) => source.key === key);
}

/** The covered ISO 3166-1 alpha-2 country codes, in registry order. */
export function listTenderCountryCodes(): string[] {
  return TENDER_COUNTRY_SOURCES.map((source) => source.countryCode);
}
